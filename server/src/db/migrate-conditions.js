// One-off migration (admin request): "show this question only if…" grows from one answer of one
// base question (universal_attributes.show_if_value_id) to a list of conditions, on base questions
// and on item questions alike (conditions JSONB — see src/lib/conditions.js). Each existing
// single condition becomes the first rule of its question; show_if_value_id itself is left as is.
// Run with --dry to only print what would change.
require("dotenv").config();
const pool = require("./pool");

const dry = process.argv.includes("--dry");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`ALTER TABLE universal_attributes ADD COLUMN IF NOT EXISTS conditions JSONB`);
    await client.query(`ALTER TABLE item_attributes ADD COLUMN IF NOT EXISTS conditions JSONB`);
    const r = await client.query(`
      UPDATE universal_attributes ua
      SET conditions = jsonb_build_object('mode', 'all', 'rules',
            jsonb_build_array(jsonb_build_object('attribute_id', v.attribute_id, 'value_ids', jsonb_build_array(v.id), 'negate', false)))
      FROM attribute_values v
      WHERE v.id = ua.show_if_value_id AND ua.conditions IS NULL
      RETURNING ua.attribute_id`);
    console.log(`existing conditions carried over: ${r.rowCount}`);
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
