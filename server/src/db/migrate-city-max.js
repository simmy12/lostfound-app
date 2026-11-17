// One-off migration (admin request): "עיר" becomes a question type the admin can pick for any
// question ("מאיזו עיר?", "עד איזו עיר?"), each allowing 1–3 cities in max_select. The existing
// city question has always allowed 3, so its max_select is set to 3 to keep it exactly as it was.
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`UPDATE attributes SET max_select = 3 WHERE is_city AND max_select <> 3 RETURNING id, name`);
    console.log(`city questions set to up to 3 cities: ${r.rowCount}`, r.rows);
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
