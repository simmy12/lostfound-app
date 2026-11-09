// One-off migration (admin request): the "עיר" question used to be recognized by its wording, so
// rewording it would have lost the city list, the up-to-3-cities field and the rep's city search.
// attributes.is_city marks it permanently, whatever its wording becomes.
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`ALTER TABLE attributes ADD COLUMN IF NOT EXISTS is_city BOOLEAN NOT NULL DEFAULT false`);
    const r = await client.query(`UPDATE attributes SET is_city = true WHERE name = 'עיר' RETURNING id, scope`);
    console.log(`questions marked as city: ${r.rowCount}`, r.rows);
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
