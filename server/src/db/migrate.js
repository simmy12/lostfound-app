// Runs the database changes in server/migrations that this database hasn't had yet, in file-name
// order. The server calls it on every start, before accepting requests: `npm run dev` updates the
// local database, and a deploy to Render updates the live one (Neon).
//
// What has already run is listed in the table schema_migrations, one row per file. Each file runs
// in its own transaction together with its row, so it either happens fully or not at all. If one
// fails the server doesn't start, and later files don't run.
//
// By hand:  npm run migrate            run what's pending
//           npm run migrate -- --dry   try what's pending, then undo it all
//
// A migration is a .sql file, or a .js file exporting `async (client) => {}` when it needs logic.
const fs = require("fs");
const path = require("path");
const pool = require("./pool");

const DIR = path.join(__dirname, "..", "..", "migrations");
const BASELINE = "0001-baseline.sql";
const LOCK_KEY = 7204101; // any fixed number: two servers starting together wait for each other

function migrationFiles() {
  const files = fs.readdirSync(DIR).filter((f) => /\.(sql|js)$/.test(f)).sort();
  const seen = new Map();
  for (const f of files) {
    const number = (f.match(/^(\d{4})-/) || [])[1];
    if (!number) throw new Error(`migration file name must start with 4 digits and a dash: ${f}`);
    if (seen.has(number)) throw new Error(`two migrations share the number ${number}: ${seen.get(number)}, ${f}`);
    seen.set(number, f);
  }
  return files;
}

async function runFile(client, file) {
  const full = path.join(DIR, file);
  if (file.endsWith(".js")) await require(full)(client);
  else await client.query(fs.readFileSync(full, "utf8"));
}

const COLUMNS = `SELECT table_name || '.' || column_name AS col FROM information_schema.columns WHERE table_schema = $1`;

// A database from before numbered migrations already has everything in the baseline, so running it
// would fail. Instead the baseline is built in a scratch schema and compared, so that a database
// that missed one of the old one-off scripts is caught here rather than marked as up to date.
async function checkAgainstBaseline(client) {
  await client.query("SAVEPOINT baseline_check");
  await client.query("CREATE SCHEMA baseline_check");
  await client.query("SET LOCAL search_path TO baseline_check");
  await runFile(client, BASELINE);
  const expected = (await client.query(COLUMNS, ["baseline_check"])).rows.map((r) => r.col);
  await client.query("ROLLBACK TO SAVEPOINT baseline_check");
  const existing = new Set((await client.query(COLUMNS, ["public"])).rows.map((r) => r.col));
  const missing = expected.filter((c) => !existing.has(c));
  if (missing.length) throw new Error(`the existing database is missing: ${missing.join(", ")}`);
}

async function hasTables(client) {
  const r = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'schema_migrations' LIMIT 1`
  );
  return r.rowCount > 0;
}

async function applyOne(client, file) {
  if (file === BASELINE && (await hasTables(client))) {
    await checkAgainstBaseline(client);
    console.log(`migration ${file}: already in place, marked as done`);
  } else {
    await runFile(client, file);
    console.log(`migration ${file}: applied`);
  }
  await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [file]);
}

// Locks for the length of the transaction (a session lock isn't reliable through Neon's pooler),
// then says what is still pending.
async function beginAndListPending(client, files) {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const done = new Set((await client.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
  return files.filter((f) => !done.has(f));
}

async function migrate({ dry = false } = {}) {
  const files = migrationFiles();
  const client = await pool.connect();
  let current = null;
  try {
    let pending = await beginAndListPending(client, files);
    if (dry) {
      for (current of pending) await applyOne(client, current);
      await client.query("ROLLBACK");
      console.log(`dry run, nothing changed (${pending.length} pending)`);
      return;
    }
    while (pending.length) {
      current = pending[0];
      await applyOne(client, current);
      await client.query("COMMIT");
      pending = await beginAndListPending(client, files);
    }
    await client.query("COMMIT");
    console.log("database is up to date");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (current) e.message = `migration ${current} failed, nothing from it was saved: ${e.message}`;
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate({ dry: process.argv.includes("--dry") })
    .then(() => pool.end())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
