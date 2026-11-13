// One-off migration (admin request): the "how many?" question of a multi-unit item can offer
// answers besides the numbers, e.g. "יותר מ-5" or "לא ידוע" (items.units_extras). Picking one means
// a single description, and the chosen answer is kept on the report (reports.units_label).
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`ALTER TABLE items ADD COLUMN IF NOT EXISTS units_extras TEXT[] NOT NULL DEFAULT '{}'`);
    await client.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS units_label TEXT`);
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
