// One-off migration (admin request): a choice question can list its answers alphabetically.
//  - attributes.sort_alpha: answers in א-ב order instead of the dragged order
//  - attributes.other_position: where the automatic "אחר" goes when sorting: end / start / sorted
//  - attribute_values.pin: 'start' / 'end' keeps an answer (e.g. "לא ידוע") out of the sorting
// Nothing changes for existing questions until the admin turns sorting on.
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS sort_alpha BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS other_position TEXT NOT NULL DEFAULT 'end'`);
    await client.query(`ALTER TABLE attributes DROP CONSTRAINT IF EXISTS attributes_other_position_check`);
    await client.query(`ALTER TABLE attributes ADD CONSTRAINT attributes_other_position_check CHECK (other_position IN ('end','start','sorted'))`);
    await client.query(`ALTER TABLE attribute_values ADD COLUMN IF NOT EXISTS pin TEXT`);
    await client.query(`ALTER TABLE attribute_values DROP CONSTRAINT IF EXISTS attribute_values_pin_check`);
    await client.query(`ALTER TABLE attribute_values ADD CONSTRAINT attribute_values_pin_check CHECK (pin IN ('start','end'))`);
    await client.query(dry ? "ROLLBACK" : "COMMIT");
    console.log(dry ? "dry run, nothing changed" : "migration applied");
  } catch (e) {
    await client.query("ROLLBACK");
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
