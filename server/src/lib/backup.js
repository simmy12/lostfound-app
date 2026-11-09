// Full database backup as one .sql file, written in plain SQL so no pg_dump is needed on the host.
// Runs inside a single read-only snapshot, so the file is consistent even if reports arrive
// meanwhile. Restore it into an EMPTY database. The file ends with COMMIT: a file cut off midway
// restores nothing at all rather than half the data.
const pool = require("../db/pool");

const q = (name) => `"${name.replace(/"/g, '""')}"`;

// plain-SQL dumping covers tables, sequences, constraints and indexes. If the database ever holds
// anything else, fail loudly rather than hand over a backup that silently misses it.
async function assertCoverable(db) {
  const r = await db.query(`
    SELECT 'view: ' || relname AS what FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('v','m','p','f')
    UNION ALL SELECT 'type: ' || typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype IN ('e','d')
    UNION ALL SELECT 'trigger: ' || tgname FROM pg_trigger WHERE NOT tgisinternal
    UNION ALL SELECT 'function: ' || proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    UNION ALL SELECT 'identity/generated column: ' || attname FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped AND (a.attidentity <> '' OR a.attgenerated <> '')
  `);
  if (r.rows.length) throw new Error("backup cannot cover: " + r.rows.map((x) => x.what).join(", "));
}

async function writeBackup(write) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    await assertCoverable(db);

    await write(`-- Full backup of the השבת אבידה database, ${new Date().toISOString()}\n`);
    await write(`-- Restore into an empty database.\n\n`);
    await write(`SET client_encoding = 'UTF8';\nSET standard_conforming_strings = on;\nSET TIME ZONE 'UTC';\nBEGIN;\n\n`);

    const seqs = (await db.query(`
      SELECT c.relname, format_type(s.seqtypid, NULL) AS type, s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, s.seqcycle,
             owner.relname AS owner_table, a.attname AS owner_column
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_sequence s ON s.seqrelid = c.oid
      LEFT JOIN pg_depend d ON d.objid = c.oid AND d.deptype = 'a' AND d.refobjsubid > 0
      LEFT JOIN pg_class owner ON owner.oid = d.refobjid
      LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      WHERE n.nspname = 'public' AND c.relkind = 'S' ORDER BY c.relname`)).rows;
    for (const s of seqs) {
      await write(`CREATE SEQUENCE ${q(s.relname)} AS ${s.type} INCREMENT ${s.seqincrement} MINVALUE ${s.seqmin} MAXVALUE ${s.seqmax} START ${s.seqstart} CACHE ${s.seqcache}${s.seqcycle ? " CYCLE" : ""};\n`);
    }
    await write("\n");

    const tables = (await db.query(`
      SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname`)).rows;

    const columnsOf = new Map();
    for (const t of tables) {
      const cols = (await db.query(`
        SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) AS def
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [t.oid])).rows;
      columnsOf.set(t.relname, cols);
      const defs = cols.map((c) => `  ${q(c.attname)} ${c.type}${c.def != null ? ` DEFAULT ${c.def}` : ""}${c.attnotnull ? " NOT NULL" : ""}`);
      await write(`CREATE TABLE ${q(t.relname)} (\n${defs.join(",\n")}\n);\n\n`);
    }

    // data comes before constraints, so the order of the tables doesn't matter. A cursor keeps the
    // photos from all being held in memory at once.
    for (const t of tables) {
      const cols = columnsOf.get(t.relname);
      const names = cols.map((c) => q(c.attname));
      const row = names.map((n) => `quote_nullable(${n}::text)`).join(" || ',' || ");
      await db.query(`DECLARE backup_cur NO SCROLL CURSOR FOR SELECT ${row} AS line FROM ${q(t.relname)}`);
      const head = `INSERT INTO ${q(t.relname)} (${names.join(", ")}) VALUES (`;
      for (;;) {
        const batch = await db.query(`FETCH 100 FROM backup_cur`);
        if (!batch.rows.length) break;
        for (const r of batch.rows) await write(`${head}${r.line});\n`);
      }
      await db.query(`CLOSE backup_cur`);
      await write("\n");
    }

    for (const t of tables) {
      const cons = (await db.query(`
        SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = $1 AND contype <> 'n'
        ORDER BY CASE contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'c' THEN 2 ELSE 3 END, conname`, [t.oid])).rows;
      t.constraints = cons;
    }
    // every primary/unique key first: a foreign key needs the key it points at
    for (const t of tables) for (const c of t.constraints.filter((x) => !x.def.startsWith("FOREIGN KEY"))) {
      await write(`ALTER TABLE ${q(t.relname)} ADD CONSTRAINT ${q(c.conname)} ${c.def};\n`);
    }
    for (const t of tables) for (const c of t.constraints.filter((x) => x.def.startsWith("FOREIGN KEY"))) {
      await write(`ALTER TABLE ${q(t.relname)} ADD CONSTRAINT ${q(c.conname)} ${c.def};\n`);
    }
    await write("\n");

    for (const t of tables) {
      const idx = await db.query(`
        SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i
        WHERE i.indrelid = $1 AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid AND c.contype IN ('p','u','x'))
        ORDER BY 1`, [t.oid]);
      for (const r of idx.rows) await write(`${r.def};\n`);
    }
    await write("\n");

    for (const s of seqs) {
      if (s.owner_table) await write(`ALTER SEQUENCE ${q(s.relname)} OWNED BY ${q(s.owner_table)}.${q(s.owner_column)};\n`);
      const v = (await db.query(`SELECT last_value, is_called FROM ${q(s.relname)}`)).rows[0];
      await write(`SELECT setval('${q(s.relname).replace(/'/g, "''")}', ${v.last_value}, ${v.is_called});\n`);
    }
    await write("\nCOMMIT;\n");
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

module.exports = { writeBackup };
