// One-off migration (admin requests, 7 Nov 2026):
//  1. items.units_hint — the note under a multi-unit item's "how many?" question, written by the
//     admin per item (was a fixed "יש לתאר כל … בנפרד" text). Existing multi-unit items keep that
//     text as their starting wording.
//  2. attribute_values.detail_required — an answer's description field (e.g. "עם שם", "תליון")
//     must be filled in; the admin can make it optional.
//  3. universal_attributes.show_if_value_id — a base question shown only when a given answer of
//     another base question is picked (e.g. "באיזו חברת אוטובוס?" only after "אוטובוס").
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  const q = (sql, params) => client.query(sql, params);
  try {
    await q("BEGIN");
    await q(`ALTER TABLE items ADD COLUMN IF NOT EXISTS units_hint TEXT`);
    const hints = await q(
      `UPDATE items SET units_hint = 'יש לתאר כל ' || name || ' בנפרד. כל אחת תקבל התאמות משלה.'
       WHERE multi_unit AND units_hint IS NULL RETURNING name`
    );
    console.log(`units hint set for: ${hints.rows.map((r) => r.name).join(", ") || "-"}`);
    await q(`ALTER TABLE attribute_values ADD COLUMN IF NOT EXISTS detail_required BOOLEAN NOT NULL DEFAULT true`);
    await q(`ALTER TABLE universal_attributes ADD COLUMN IF NOT EXISTS show_if_value_id INTEGER REFERENCES attribute_values(id) ON DELETE SET NULL`);
    console.log("detail_required and show_if_value_id ready");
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
