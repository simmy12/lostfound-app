// ERASES the whole database and builds an empty one from server/migrations. Local use only.
require("dotenv").config();
const pool = require("./pool");
const { migrate } = require("./migrate");

async function run() {
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  } finally {
    client.release();
  }
  await migrate();
  console.log("schema applied");
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
