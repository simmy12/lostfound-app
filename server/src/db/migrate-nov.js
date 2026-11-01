// One-off migration (admin requests, Nov 2026):
//  1. question type 'date' (calendar, exact day or a range of up to 3 months); the existing
//     "תאריך..." text questions become 'date'.
//  2. follow-up questions: a question can belong to an answer (attributes.parent_value_id) and is
//     asked only when that answer is picked — e.g. "תחבורה ציבורית" -> "איזו חברה?" + "איזה קו?".
//  3. report_photos — up to 2 photos per report, uploaded by the reporter (resized in the browser).
//  4. contact_fields — the "פרטי קשר" section is admin-defined (labels, type, required, order,
//     add/remove). The four original fields keep their report columns; added fields store their
//     answers in report_contact_values.
//  5. answer follow-up wording: "עם שם" -> "נא לרשום את השם", "תליון" -> "נא לתאר את התליון כמה שיותר".
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  const q = (sql, params) => client.query(sql, params);
  try {
    await q("BEGIN");

    // 1. date questions
    await q(`ALTER TABLE attributes DROP CONSTRAINT IF EXISTS attributes_input_type_check`);
    await q(`ALTER TABLE attributes ADD CONSTRAINT attributes_input_type_check
             CHECK (input_type IN ('single','multi','text','number','boolean','date'))`);
    const dates = await q(`UPDATE attributes SET input_type = 'date' WHERE name LIKE 'תאריך%' AND input_type = 'text' RETURNING name`);
    console.log(`date questions: ${dates.rowCount} (${[...new Set(dates.rows.map((r) => r.name))].join(", ")})`);

    // 2. follow-up questions
    await q(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS parent_value_id INTEGER REFERENCES attribute_values(id) ON DELETE CASCADE`);
    await q(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS followup_order INTEGER NOT NULL DEFAULT 0`);
    await q(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS followup_required BOOLEAN NOT NULL DEFAULT false`);
    await q(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS followup_allow_other BOOLEAN NOT NULL DEFAULT true`);
    await q(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS followup_weight INTEGER NOT NULL DEFAULT 5`);
    console.log("follow-up question columns ready");

    // 3. photos
    await q(`CREATE TABLE IF NOT EXISTS report_photos (
               id         SERIAL PRIMARY KEY,
               report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
               mime       TEXT NOT NULL,
               data       BYTEA NOT NULL,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now()
             )`);
    console.log("report_photos ready");

    // 4. contact fields
    await q(`CREATE TABLE IF NOT EXISTS contact_fields (
               id            SERIAL PRIMARY KEY,
               column_name   TEXT UNIQUE,  -- the reports column of an original field; NULL for added ones
               label         TEXT NOT NULL,
               field_type    TEXT NOT NULL DEFAULT 'text' CHECK (field_type IN ('text','tel','email')),
               required      BOOLEAN NOT NULL DEFAULT false,
               active        BOOLEAN NOT NULL DEFAULT true, -- "deleted" fields are kept for past reports
               display_order INTEGER NOT NULL DEFAULT 0
             )`);
    await q(`CREATE TABLE IF NOT EXISTS report_contact_values (
               report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
               field_id  INTEGER NOT NULL REFERENCES contact_fields(id) ON DELETE CASCADE,
               value     TEXT NOT NULL,
               PRIMARY KEY (report_id, field_id)
             )`);
    const seeded = await q(
      `INSERT INTO contact_fields (column_name, label, field_type, display_order) VALUES
         ('contact_name', 'שם מלא', 'text', 0),
         ('contact_phone', 'טלפון', 'tel', 1),
         ('contact_phone2', 'טלפון נוסף', 'tel', 2),
         ('contact_email', 'אימייל', 'email', 3)
       ON CONFLICT (column_name) DO NOTHING RETURNING id`
    );
    console.log(`contact fields seeded: ${seeded.rowCount}`);

    // 5. follow-up wording
    const names = await q(`UPDATE attribute_values SET detail_kind = 'text', detail_prompt = 'נא לרשום את השם'
                           WHERE value LIKE '%עם שם%' AND (detail_kind IS NULL OR detail_kind = 'text') RETURNING id`);
    const pendants = await q(`UPDATE attribute_values SET detail_kind = 'text', detail_prompt = 'נא לתאר את התליון כמה שיותר'
                              WHERE value LIKE '%תליון%' AND (detail_kind IS NULL OR detail_kind = 'text') RETURNING id`);
    console.log(`"עם שם" answers: ${names.rowCount} | "תליון" answers: ${pendants.rowCount}`);

    await q(dry ? "ROLLBACK" : "COMMIT");
    console.log(dry ? "dry run, nothing changed" : "migration applied");
  } catch (e) {
    await q("ROLLBACK");
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
