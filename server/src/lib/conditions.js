// "Show this question only if…" conditions, set by the admin on a base question (about other base
// questions) or on an item's question (about other questions of the same item). Stored as JSON:
//   { mode: "all" | "any",
//     rules: [{ attribute_id, value_ids: [...], negate }] }
// A rule holds when one of value_ids is picked in that question (negate: when none of them is).
// "all" needs every rule, "any" at least one. null = always shown.

function normalizeConditions(input) {
  if (!input || !Array.isArray(input.rules)) return null;
  const rules = input.rules
    .map((r) => ({
      attribute_id: Number(r.attribute_id),
      value_ids: [...new Set((r.value_ids || []).map(Number))].filter(Number.isInteger),
      negate: !!r.negate,
    }))
    .filter((r) => Number.isInteger(r.attribute_id) && r.value_ids.length);
  if (!rules.length) return null;
  return { mode: input.mode === "any" ? "any" : "all", rules };
}

// the questions a condition may point at: other base questions for a base question, other
// questions of the same item for an item's question — each with the ids of its visible answers
async function allowedTargets(db, itemId) {
  const r = itemId == null
    ? await db.query(`SELECT a.id, array_agg(v.id) FILTER (WHERE v.id IS NOT NULL AND NOT v.hidden) AS vals
        FROM universal_attributes ua JOIN attributes a ON a.id = ua.attribute_id
        LEFT JOIN attribute_values v ON v.attribute_id = a.id GROUP BY a.id`)
    : await db.query(`SELECT a.id, array_agg(v.id) FILTER (WHERE v.id IS NOT NULL AND NOT v.hidden) AS vals
        FROM item_attributes ia JOIN attributes a ON a.id = ia.attribute_id
        LEFT JOIN attribute_values v ON v.attribute_id = a.id WHERE ia.item_id = $1 GROUP BY a.id`, [itemId]);
  return new Map(r.rows.map((x) => [x.id, new Set(x.vals || [])]));
}

// keeps only rules about allowed questions and their existing answers, never about the question itself
function prune(conditions, targets, selfId) {
  const c = normalizeConditions(conditions);
  if (!c) return null;
  c.rules = c.rules
    .filter((r) => r.attribute_id !== selfId && targets.has(r.attribute_id))
    .map((r) => ({ ...r, value_ids: r.value_ids.filter((v) => targets.get(r.attribute_id).has(v)) }))
    .filter((r) => r.value_ids.length);
  return c.rules.length ? c : null;
}

// after a question or answer is deleted/hidden: drop the rules that pointed at it, so a question
// never silently stops showing because of a condition that can no longer be met
async function cleanConditions(db) {
  const rows = (await db.query(`
    SELECT NULL::int AS item_id, attribute_id, conditions FROM universal_attributes WHERE conditions IS NOT NULL
    UNION ALL SELECT item_id, attribute_id, conditions FROM item_attributes WHERE conditions IS NOT NULL`)).rows;
  const cache = new Map();
  for (const row of rows) {
    const key = row.item_id ?? "base";
    if (!cache.has(key)) cache.set(key, await allowedTargets(db, row.item_id));
    const next = prune(row.conditions, cache.get(key), row.attribute_id);
    if (JSON.stringify(next) === JSON.stringify(row.conditions)) continue;
    if (row.item_id == null) {
      await db.query(`UPDATE universal_attributes SET conditions = $1 WHERE attribute_id = $2`, [next, row.attribute_id]);
    } else {
      await db.query(`UPDATE item_attributes SET conditions = $1 WHERE item_id = $2 AND attribute_id = $3`, [next, row.item_id, row.attribute_id]);
    }
  }
}

module.exports = { normalizeConditions, allowedTargets, prune, cleanConditions };
