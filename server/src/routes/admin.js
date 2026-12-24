const express = require("express");
const pool = require("../db/pool");
const asyncHandler = require("../lib/asyncHandler");
const { attachValues, QUESTION_COLUMNS } = require("../lib/questions");
const { writeBackup } = require("../lib/backup");
const { allowedTargets, prune, cleanConditions } = require("../lib/conditions");
const crypto = require("crypto");

const router = express.Router();

// update weight / required / allow_other ("אחר" offered) of an item-specific attribute
router.put("/admin/item-attributes/:itemId/:attributeId", asyncHandler(async (req, res) => {
  const { weight, required, allow_other } = req.body;
  await pool.query(
    `UPDATE item_attributes SET
       weight      = COALESCE($1, weight),
       required    = COALESCE($2, required),
       allow_other = COALESCE($3, allow_other)
     WHERE item_id = $4 AND attribute_id = $5`,
    [weight, required, allow_other, req.params.itemId, req.params.attributeId]
  );
  res.json({ ok: true });
}));

// update weight / required / allow_other of a universal attribute
router.put("/admin/universal-attributes/:attributeId", asyncHandler(async (req, res) => {
  const { weight, required, allow_other } = req.body;
  // show_if_value_id: only ask this question when that answer is picked; null = always ask
  const hasCondition = "show_if_value_id" in req.body;
  await pool.query(
    `UPDATE universal_attributes SET
       weight      = COALESCE($1, weight),
       required    = COALESCE($2, required),
       allow_other = COALESCE($3, allow_other),
       show_if_value_id = CASE WHEN $5::boolean THEN $6::int ELSE show_if_value_id END
     WHERE attribute_id = $4`,
    [weight, required, allow_other, req.params.attributeId, hasCondition, hasCondition ? req.body.show_if_value_id || null : null]
  );
  res.json({ ok: true });
}));

// "show this question only if…" — the whole list of conditions at once (null / no rules = always)
router.put("/admin/universal-attributes/:attributeId/conditions", asyncHandler(async (req, res) => {
  const id = Number(req.params.attributeId);
  const conditions = prune(req.body.conditions, await allowedTargets(pool, null), id);
  await pool.query(`UPDATE universal_attributes SET conditions = $1 WHERE attribute_id = $2`, [conditions, id]);
  res.json({ conditions });
}));

router.put("/admin/item-attributes/:itemId/:attributeId/conditions", asyncHandler(async (req, res) => {
  const itemId = Number(req.params.itemId);
  const id = Number(req.params.attributeId);
  const conditions = prune(req.body.conditions, await allowedTargets(pool, itemId), id);
  await pool.query(`UPDATE item_attributes SET conditions = $1 WHERE item_id = $2 AND attribute_id = $3`, [conditions, itemId, id]);
  res.json({ conditions });
}));

// rename a question's wording — shared by every item/universal report that asks it
router.put("/admin/attributes/:id/name", asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "name is required" });
  const r = await pool.query(`UPDATE attributes SET name = $1 WHERE id = $2 RETURNING id`, [name.trim(), req.params.id]);
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// Every item has its own, independent copy of each question it asks — editing "חברה" on one item
// never touches "חברה" on another. These helpers create/copy a question and attach it to one item.

// "אחר" is never a regular answer — it's the automatic free-text option each question turns on
// or off with its "אפשר אחר" checkbox
const isOtherText = (v) => String(v).trim().startsWith("אחר");

// default description fields, unless the admin already set one — applied whenever answers are
// added, reworded or copied: "עם שם" asks for the name, "תליון" asks to describe the pendant
async function askNameWhereNeeded(db, attributeId) {
  await db.query(
    `UPDATE attribute_values SET detail_kind = 'text',
       detail_prompt = CASE WHEN value LIKE '%עם שם%' THEN 'נא לרשום את השם' ELSE 'נא לתאר את התליון כמה שיותר' END
     WHERE attribute_id = $1 AND detail_kind IS NULL AND (value LIKE '%עם שם%' OR value LIKE '%תליון%')`,
    [attributeId]
  );
}

// "city" isn't a stored type: it's a free-text question marked is_city (city list, autocomplete),
// with max_select = how many cities may be given (1–3)
const cityMax = (n) => Math.min(3, Math.max(1, Number(n) || 1));
// likewise "select" is a single choice marked is_dropdown, and "busline" a text question marked is_busline
const storedType = (t) => ({
  input_type: t === "city" || t === "busline" ? "text" : t === "select" ? "single" : t,
  is_city: t === "city", is_dropdown: t === "select", is_busline: t === "busline",
});

async function createAttribute(db, { name, input_type, scope, values, max_select = 2 }) {
  const t = storedType(input_type);
  const r = await db.query(
    `INSERT INTO attributes (name, input_type, scope, max_select, is_city, is_dropdown, is_busline) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [name, t.input_type, scope, t.is_city ? cityMax(max_select) : max_select, t.is_city, t.is_dropdown, t.is_busline]
  );
  const id = r.rows[0].id;
  const clean = values.filter((v) => !isOtherText(v));
  for (let i = 0; i < clean.length; i++) {
    await db.query(`INSERT INTO attribute_values (attribute_id, value, display_order) VALUES ($1,$2,$3)`, [id, clean[i], i]);
  }
  await askNameWhereNeeded(db, id);
  return id;
}

// attach a question to an item, appended after the item's existing questions
async function linkToItem(db, attributeId, itemId) {
  await db.query(
    `INSERT INTO item_attributes (item_id, attribute_id, display_order)
     VALUES ($1, $2, (SELECT COALESCE(MAX(display_order)+1,0) FROM item_attributes WHERE item_id = $1))`,
    [itemId, attributeId]
  );
}

// a fresh, independent copy of an existing question: name, type, max picks and its visible
// answers in order, each with its follow-up ("מבקש פירוט") settings
async function copyAttribute(db, sourceId, parentValueId = null) {
  const a = await db.query(
    `SELECT name, input_type, max_select, is_city, is_dropdown, is_busline, hint, sort_alpha, other_position, followup_order, followup_required, followup_allow_other, followup_weight
     FROM attributes WHERE id = $1`,
    [sourceId]
  );
  if (!a.rows.length) return null;
  const src = a.rows[0];
  const id = await createAttribute(db, { ...src, scope: "item", values: [] });
  await db.query(`UPDATE attributes SET is_city = $1, sort_alpha = $2, other_position = $3, is_dropdown = $5, is_busline = $6, hint = $7 WHERE id = $4`,
    [src.is_city, src.sort_alpha, src.other_position, id, src.is_dropdown, src.is_busline, src.hint]);
  if (parentValueId) {
    await db.query(
      `UPDATE attributes SET parent_value_id = $1, followup_order = $2, followup_required = $3, followup_allow_other = $4, followup_weight = $5
       WHERE id = $6`,
      [parentValueId, src.followup_order, src.followup_required, src.followup_allow_other, src.followup_weight, id]
    );
  }
  const copied = await db.query(
    `INSERT INTO attribute_values (attribute_id, value, display_order, detail_kind, detail_prompt, detail_required, pin)
     SELECT $1, value, display_order, detail_kind, detail_prompt, detail_required, pin
     FROM attribute_values WHERE attribute_id = $2 AND NOT hidden
     RETURNING id, value`,
    [id, sourceId]
  );
  // follow-up questions hang off answers: copy each onto the matching answer of the copy
  const fus = await db.query(
    `SELECT f.id, v.value FROM attributes f JOIN attribute_values v ON v.id = f.parent_value_id
     WHERE v.attribute_id = $1 AND NOT v.hidden`,
    [sourceId]
  );
  for (const fu of fus.rows) {
    const target = copied.rows.find((c) => c.value === fu.value);
    if (target) await copyAttribute(db, fu.id, target.id);
  }
  return id;
}

// copy a question onto an item together with its per-item settings (required, "אחר", weight)
// taken from fromItemId's link — or from any item asking it when fromItemId isn't given
async function copyQuestionToItem(db, sourceId, itemId, fromItemId) {
  const copyId = await copyAttribute(db, sourceId);
  if (!copyId) return null;
  const link = await db.query(
    `SELECT required, allow_other, weight FROM item_attributes WHERE attribute_id = $1 ORDER BY (item_id = $2) DESC LIMIT 1`,
    [sourceId, fromItemId || 0]
  );
  await linkToItem(db, copyId, itemId);
  if (link.rows.length) {
    const { required, allow_other, weight } = link.rows[0];
    await db.query(
      `UPDATE item_attributes SET required = $1, allow_other = $2, weight = $3 WHERE item_id = $4 AND attribute_id = $5`,
      [required, allow_other, weight, itemId, copyId]
    );
  }
  return copyId;
}

// after copying questions from one item to another: their conditions come along, pointed at the
// copies (answers matched by wording). Rules about questions that weren't copied are dropped.
async function copyConditions(db, fromItemId, toItemId, pairs) {
  const newId = new Map(pairs);
  const valueMap = async (oldAttr, newAttr) => {
    const r = await db.query(
      `SELECT o.id AS old_id, n.id AS new_id FROM attribute_values o JOIN attribute_values n ON n.value = o.value
       WHERE o.attribute_id = $1 AND n.attribute_id = $2`,
      [oldAttr, newAttr]
    );
    return new Map(r.rows.map((x) => [x.old_id, x.new_id]));
  };
  const targets = await allowedTargets(db, toItemId);
  for (const [oldAttr, copyAttr] of pairs) {
    const c = (await db.query(`SELECT conditions FROM item_attributes WHERE item_id = $1 AND attribute_id = $2`, [fromItemId, oldAttr])).rows[0]?.conditions;
    if (!c?.rules?.length) continue;
    const rules = [];
    for (const r of c.rules) {
      if (!newId.has(r.attribute_id)) continue;
      const vm = await valueMap(r.attribute_id, newId.get(r.attribute_id));
      rules.push({ ...r, attribute_id: newId.get(r.attribute_id), value_ids: r.value_ids.map((v) => vm.get(v)).filter(Boolean) });
    }
    const next = prune({ mode: c.mode, rules }, targets, copyAttr);
    await db.query(`UPDATE item_attributes SET conditions = $1 WHERE item_id = $2 AND attribute_id = $3`, [next, toItemId, copyAttr]);
  }
}

// runs fn inside a transaction on a dedicated client
async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

// every question (item and base) with the item asking it — feeds "copy an existing question" and
// "copy answers from another list"
router.get("/admin/attributes", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT a.id, a.name, a.input_type, a.scope,
            COALESCE(array_agg(i.name ORDER BY i.name) FILTER (WHERE i.id IS NOT NULL), '{}') AS item_names
     FROM attributes a
     LEFT JOIN item_attributes ia ON ia.attribute_id = a.id
     LEFT JOIN items i ON i.id = ia.item_id
     LEFT JOIN universal_attributes ua ON ua.attribute_id = a.id
     WHERE ia.item_id IS NOT NULL OR ua.attribute_id IS NOT NULL
     GROUP BY a.id ORDER BY a.scope DESC, a.name, MIN(i.name)`
  );
  res.json(r.rows);
}));

// give one or more items their own copy of an existing question (with its answer list)
router.post("/admin/attributes/:id/items", asyncHandler(async (req, res) => {
  const { item_ids } = req.body;
  if (!Array.isArray(item_ids) || !item_ids.length) return res.status(400).json({ error: "item_ids is required" });
  await inTransaction(async (db) => {
    for (const itemId of item_ids) await copyQuestionToItem(db, req.params.id, itemId);
  });
  res.json({ ok: true });
}));

// all the questions of an item (or just attribute_ids), onto another item; resolves the count
async function copyQuestions(db, fromItemId, toItemId, attributeIds) {
  const src = await db.query(`SELECT attribute_id FROM item_attributes WHERE item_id = $1 ORDER BY display_order`, [fromItemId]);
  const ids = src.rows.map((r) => r.attribute_id).filter((id) => !attributeIds || attributeIds.includes(id));
  const pairs = [];
  for (const id of ids) pairs.push([id, await copyQuestionToItem(db, id, toItemId, fromItemId)]);
  await copyConditions(db, Number(fromItemId), Number(toItemId), pairs.filter((p) => p[1]));
  return ids.length;
}

// copy questions from another item onto this one, everything included (answers and their order,
// follow-ups, type, max picks, required, "אחר", weight) — all of them, or just attribute_ids
router.post("/admin/items/:id/copy-questions", asyncHandler(async (req, res) => {
  const { from_item_id, attribute_ids } = req.body;
  if (!from_item_id) return res.status(400).json({ error: "from_item_id is required" });
  const count = await inTransaction((db) => copyQuestions(db, from_item_id, req.params.id, attribute_ids));
  res.json({ ok: true, count });
}));

router.put("/admin/items/:id/question-order", asyncHandler(async (req, res) => {
  const { attribute_ids } = req.body;
  if (!Array.isArray(attribute_ids)) return res.status(400).json({ error: "attribute_ids is required" });
  await pool.query(
    `UPDATE item_attributes ia SET display_order = o.pos
     FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos)
     WHERE ia.attribute_id = o.id AND ia.item_id = $2`,
    [attribute_ids, req.params.id]
  );
  res.json({ ok: true });
}));

// create a brand-new question, either as a base question asked on every report, or for one or
// more items (item_id / item_ids) — each item getting its own independent copy
router.post("/admin/attributes", asyncHandler(async (req, res) => {
  const { name, input_type = "single", values = [], item_id, universal, max_select } = req.body;
  if (!INPUT_TYPES.includes(input_type)) return res.status(400).json({ error: "invalid input_type" });
  const itemIds = req.body.item_ids || (item_id ? [item_id] : []);
  if (!name) return res.status(400).json({ error: "name is required" });
  if (!itemIds.length && !universal) return res.status(400).json({ error: "item_id(s) or universal is required" });

  const id = await inTransaction(async (db) => {
    if (universal) {
      const attributeId = await createAttribute(db, { name, input_type, scope: "universal", values, max_select });
      await db.query(
        `INSERT INTO universal_attributes (attribute_id, display_order)
         VALUES ($1, (SELECT COALESCE(MAX(display_order)+1,0) FROM universal_attributes))`,
        [attributeId]
      );
      return attributeId;
    }
    let first = null;
    for (const itemId of itemIds) {
      const attributeId = await createAttribute(db, { name, input_type, scope: "item", values, max_select });
      await linkToItem(db, attributeId, itemId);
      first ??= attributeId;
    }
    return first;
  });
  res.status(201).json({ id });
}));

// remove a question from an item. Since every item has its own copy, the question itself is then
// deleted too — unless past reports answered it, in which case it's kept so those answers survive.
router.delete("/admin/items/:itemId/attributes/:attributeId", asyncHandler(async (req, res) => {
  const { itemId, attributeId } = req.params;
  await pool.query(`DELETE FROM item_attributes WHERE item_id = $1 AND attribute_id = $2`, [itemId, attributeId]);
  await pool.query(
    `DELETE FROM attributes a WHERE a.id = $1 AND a.scope = 'item'
       AND NOT EXISTS (SELECT 1 FROM item_attributes WHERE attribute_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM report_attribute_values WHERE attribute_id = a.id)`,
    [attributeId]
  );
  await cleanConditions(pool);
  res.json({ ok: true });
}));

// delete a base question entirely — cascades to its values and every past answer recorded for it.
// Destructive; the client confirms with the admin before calling this.
router.delete("/admin/attributes/:id", asyncHandler(async (req, res) => {
  await pool.query(`DELETE FROM attributes WHERE id = $1`, [req.params.id]);
  await cleanConditions(pool);
  res.json({ ok: true });
}));

// copy another list's answers into this one (appended in the source's order; answers already in
// this list are skipped, hidden ones are brought back)
router.post("/admin/attributes/:attributeId/values/copy", asyncHandler(async (req, res) => {
  const { from_attribute_id } = req.body;
  if (!from_attribute_id) return res.status(400).json({ error: "from_attribute_id is required" });
  const r = await pool.query(
    `INSERT INTO attribute_values (attribute_id, value, display_order)
     SELECT $1, src.value,
            (SELECT COALESCE(MAX(display_order), -1) FROM attribute_values WHERE attribute_id = $1) + src.n
     FROM (SELECT value, ROW_NUMBER() OVER (ORDER BY display_order) AS n
           FROM attribute_values WHERE attribute_id = $2 AND NOT hidden AND value NOT LIKE 'אחר%') src
     ON CONFLICT (attribute_id, value) DO UPDATE SET hidden = false WHERE attribute_values.hidden
     RETURNING id`,
    [req.params.attributeId, from_attribute_id]
  );
  await askNameWhereNeeded(pool, req.params.attributeId);
  res.json({ ok: true, count: r.rowCount });
}));

const INPUT_TYPES = ["single", "select", "multi", "text", "number", "date", "city", "busline"];

router.put("/admin/attributes/:id/type", asyncHandler(async (req, res) => {
  const { input_type, max_select } = req.body;
  if (!INPUT_TYPES.includes(input_type)) return res.status(400).json({ error: "invalid input_type" });
  const max = Number(max_select);
  if (input_type === "multi" && !(Number.isInteger(max) && max >= 2)) {
    return res.status(400).json({ error: "max_select must be a whole number of at least 2" });
  }
  const t = storedType(input_type);
  const r = await pool.query(
    `UPDATE attributes SET input_type = $1, max_select = COALESCE($2, max_select), is_city = $4, is_dropdown = $5, is_busline = $6 WHERE id = $3 RETURNING id`,
    [t.input_type, input_type === "multi" ? max : t.is_city ? cityMax(max_select) : null, req.params.id, t.is_city, t.is_dropdown, t.is_busline]
  );
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// the small explanation under a question ("" removes it), and for a bus line question the question
// that asks for the company (line_of; null = no suggestions)
router.put("/admin/attributes/:id/details", asyncHandler(async (req, res) => {
  const { hint, line_of } = req.body;
  const r = await pool.query(
    `UPDATE attributes SET hint = CASE WHEN $1::boolean THEN NULLIF($2, '') ELSE hint END,
       line_of = CASE WHEN $3::boolean THEN $4::int ELSE line_of END WHERE id = $5 RETURNING id`,
    [hint !== undefined, String(hint || "").trim(), line_of !== undefined, Number(line_of) || null, req.params.id]
  );
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// add a selectable value to an attribute
router.post("/admin/attributes/:attributeId/values", asyncHandler(async (req, res) => {
  const { value } = req.body;
  if (!value) return res.status(400).json({ error: "value is required" });
  if (isOtherText(value)) return res.status(400).json({ error: "\"אחר\" אינו תשובה רגילה — יש לסמן \"אפשר אחר\" בשאלה" });
  const r = await pool.query(
    `INSERT INTO attribute_values (attribute_id, value, display_order)
     VALUES ($1, $2, (SELECT COALESCE(MAX(display_order)+1,0) FROM attribute_values WHERE attribute_id = $1))
     ON CONFLICT (attribute_id, value) DO UPDATE SET hidden = false RETURNING id`,
    [req.params.attributeId, value]
  );
  await askNameWhereNeeded(pool, req.params.attributeId);
  res.status(201).json(r.rows[0] || {});
}));

// set the display order of an attribute's values (admin drags the answer tags) — value_ids in the
// new order; values not listed (e.g. hidden ones) keep their old position number
router.put("/admin/attributes/:attributeId/values/order", asyncHandler(async (req, res) => {
  const { value_ids } = req.body;
  if (!Array.isArray(value_ids)) return res.status(400).json({ error: "value_ids is required" });
  await pool.query(
    `UPDATE attribute_values v SET display_order = o.pos
     FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos)
     WHERE v.id = o.id AND v.attribute_id = $2`,
    [value_ids, req.params.attributeId]
  );
  res.json({ ok: true });
}));

// reword an answer in place — it keeps its id, so reports that already picked it still show it
// (with the new wording) and still match against new reports that pick it
router.put("/admin/attribute-values/:id", asyncHandler(async (req, res) => {
  const value = (req.body.value || "").trim();
  if (!value) return res.status(400).json({ error: "value is required" });
  if (isOtherText(value)) return res.status(400).json({ error: "\"אחר\" אינו תשובה רגילה" });
  try {
    const r = await pool.query(`UPDATE attribute_values SET value = $1 WHERE id = $2 RETURNING attribute_id`, [value, req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: "not found" });
    await askNameWhereNeeded(pool, r.rows[0].attribute_id);
  } catch (e) {
    if (e.code === "23505") return res.status(400).json({ error: "תשובה בשם הזה כבר קיימת ברשימה" });
    throw e;
  }
  res.json({ ok: true });
}));

// א-ב sorting of a question's answers, and where its automatic "אחר" goes then
router.put("/admin/attributes/:id/sorting", asyncHandler(async (req, res) => {
  const { sort_alpha } = req.body;
  const pos = req.body.other_position;
  if (pos != null && !["end", "start", "sorted"].includes(pos)) return res.status(400).json({ error: "invalid other_position" });
  const r = await pool.query(
    `UPDATE attributes SET sort_alpha = COALESCE($1, sort_alpha), other_position = COALESCE($2, other_position) WHERE id = $3 RETURNING id`,
    [sort_alpha ?? null, pos ?? null, req.params.id]
  );
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// keep one answer at the start or the end of a sorted list (pin: "start" / "end" / null)
router.put("/admin/attribute-values/:id/pin", asyncHandler(async (req, res) => {
  const pin = req.body.pin || null;
  if (pin && !["start", "end"].includes(pin)) return res.status(400).json({ error: "invalid pin" });
  await pool.query(`UPDATE attribute_values SET pin = $1 WHERE id = $2`, [pin, req.params.id]);
  res.json({ ok: true });
}));

// ---- follow-up questions: asked only when a given answer is picked ----

router.post("/admin/attribute-values/:id/followups", asyncHandler(async (req, res) => {
  const { name, input_type = "single", values = [], max_select } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "name is required" });
  if (!INPUT_TYPES.includes(input_type)) return res.status(400).json({ error: "invalid input_type" });
  const v = await pool.query(`SELECT a.scope FROM attribute_values v JOIN attributes a ON a.id = v.attribute_id WHERE v.id = $1`, [req.params.id]);
  if (!v.rows.length) return res.status(404).json({ error: "answer not found" });
  const id = await inTransaction(async (db) => {
    const newId = await createAttribute(db, { name: name.trim(), input_type, scope: v.rows[0].scope, values, max_select });
    await db.query(
      `UPDATE attributes SET parent_value_id = $1,
         followup_order = (SELECT COALESCE(MAX(f.followup_order) + 1, 0) FROM attributes f WHERE f.parent_value_id IN (
           SELECT sib.id FROM attribute_values sib JOIN attribute_values me ON me.attribute_id = sib.attribute_id WHERE me.id = $1))
       WHERE id = $2`,
      [req.params.id, newId]
    );
    return newId;
  });
  res.status(201).json({ id });
}));

router.put("/admin/attributes/:id/followup-settings", asyncHandler(async (req, res) => {
  const { required, allow_other, weight } = req.body;
  await pool.query(
    `UPDATE attributes SET followup_required = COALESCE($1, followup_required),
       followup_allow_other = COALESCE($2, followup_allow_other), followup_weight = COALESCE($3, followup_weight)
     WHERE id = $4 AND parent_value_id IS NOT NULL`,
    [required, allow_other, weight, req.params.id]
  );
  // show it for another answer of the same question
  if (req.body.parent_value_id) await pool.query(
    `UPDATE attributes f SET parent_value_id = n.id FROM attribute_values o, attribute_values n
     WHERE f.id = $1 AND o.id = f.parent_value_id AND n.id = $2 AND n.attribute_id = o.attribute_id`,
    [req.params.id, req.body.parent_value_id]
  );
  res.json({ ok: true });
}));

router.put("/admin/followups-order", asyncHandler(async (req, res) => {
  const { attribute_ids } = req.body;
  if (!Array.isArray(attribute_ids)) return res.status(400).json({ error: "attribute_ids is required" });
  await pool.query(
    `UPDATE attributes a SET followup_order = o.pos
     FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos) WHERE a.id = o.id AND a.parent_value_id IS NOT NULL`,
    [attribute_ids]
  );
  res.json({ ok: true });
}));

router.put("/admin/universal-attributes-order", asyncHandler(async (req, res) => {
  const { attribute_ids } = req.body;
  if (!Array.isArray(attribute_ids)) return res.status(400).json({ error: "attribute_ids is required" });
  await pool.query(
    `UPDATE universal_attributes ua SET display_order = o.pos
     FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos) WHERE ua.attribute_id = o.id`,
    [attribute_ids]
  );
  res.json({ ok: true });
}));

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

// download a full backup as a .sql file. The admin screen has no login, and this hands over every
// reporter's details, so it has its own password (BACKUP_PASSWORD on the server).
router.post("/admin/backup", asyncHandler(async (req, res) => {
  const expected = process.env.BACKUP_PASSWORD;
  if (!expected) return res.status(503).json({ error: "BACKUP_PASSWORD is not set" });
  if (!crypto.timingSafeEqual(sha(req.body.password || ""), sha(expected))) return res.status(401).json({ error: "wrong password" });

  res.set("Content-Type", "application/sql; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="backup-${new Date().toISOString().slice(0, 10)}.sql"`);
  const write = (chunk) => new Promise((resolve, reject) => {
    if (res.destroyed) return reject(new Error("client disconnected"));
    if (res.write(chunk)) return resolve();
    const done = (err) => { res.off("drain", onDrain); res.off("close", onClose); err ? reject(err) : resolve(); };
    const onDrain = () => done();
    const onClose = () => done(new Error("client disconnected"));
    res.once("drain", onDrain);
    res.once("close", onClose);
  });
  try {
    await writeBackup(write);
    res.end();
  } catch (e) {
    console.error("backup failed:", e.message);
    res.destroy(); // breaks the download, so a partial file is never mistaken for a backup
  }
}));

// delete one report for good (the admin's "דיווחים שהתקבלו" screen). The admin screen has no
// login, so this asks for the same password as the backup. Its answers, photos, contact details,
// matches and links to other reports go with it (ON DELETE CASCADE); the other reports stay.
router.post("/admin/reports/:id/delete", asyncHandler(async (req, res) => {
  const expected = process.env.BACKUP_PASSWORD;
  if (!expected) return res.status(503).json({ error: "BACKUP_PASSWORD is not set" });
  if (!crypto.timingSafeEqual(sha(req.body.password || ""), sha(expected))) return res.status(401).json({ error: "wrong password" });
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "bad id" });
  const r = await pool.query(`DELETE FROM reports WHERE id = $1`, [id]);
  if (!r.rowCount) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// set one of the report form's fixed texts; an empty value goes back to the default wording
router.put("/admin/ui-texts/:key", asyncHandler(async (req, res) => {
  const value = (req.body.value || "").trim();
  if (!value) await pool.query(`DELETE FROM ui_texts WHERE key = $1`, [req.params.key]);
  else {
    await pool.query(
      `INSERT INTO ui_texts (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2`,
      [req.params.key, value]
    );
  }
  res.json({ ok: true });
}));

// one of the form's settings (order of its parts etc.); the keys and defaults are in client/src/settings.js
router.put("/admin/settings/:key", asyncHandler(async (req, res) => {
  if (req.body.value == null) return res.status(400).json({ error: "value is required" });
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = $2::jsonb`,
    [req.params.key, JSON.stringify(req.body.value)]
  );
  res.json({ ok: true });
}));

// ---- the "פרטי קשר" section: admin-defined fields ----
const cleanList = (list) => [...new Set((Array.isArray(list) ? list : []).map((x) => String(x).trim()).filter(Boolean))];
const CONTACT_TYPES = ["text", "tel", "email"];

router.get("/admin/contact-fields", asyncHandler(async (req, res) => {
  const r = await pool.query(`SELECT * FROM contact_fields WHERE active ORDER BY display_order, id`);
  res.json(r.rows);
}));

router.post("/admin/contact-fields", asyncHandler(async (req, res) => {
  const label = (req.body.label || "").trim();
  const type = CONTACT_TYPES.includes(req.body.field_type) ? req.body.field_type : "text";
  if (!label) return res.status(400).json({ error: "label is required" });
  const r = await pool.query(
    `INSERT INTO contact_fields (label, field_type, options, display_order)
     VALUES ($1, $2, $3::text[], (SELECT COALESCE(MAX(display_order) + 1, 0) FROM contact_fields)) RETURNING id`,
    [label, type, cleanList(req.body.options)]
  );
  res.status(201).json(r.rows[0]);
}));

// rename / change type / required / "delete" (active=false keeps it for past reports)
router.put("/admin/contact-fields/:id", asyncHandler(async (req, res) => {
  const { required, active } = req.body;
  const label = req.body.label == null ? null : req.body.label.trim() || null;
  const type = CONTACT_TYPES.includes(req.body.field_type) ? req.body.field_type : null;
  await pool.query(
    `UPDATE contact_fields SET label = COALESCE($1, label), field_type = COALESCE($2, field_type),
       required = COALESCE($3, required), active = COALESCE($4, active), options = COALESCE($6::text[], options) WHERE id = $5`,
    [label, type, required, active, req.params.id, req.body.options ? cleanList(req.body.options) : null]
  );
  res.json({ ok: true });
}));

router.put("/admin/contact-fields-order", asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids)) return res.status(400).json({ error: "ids is required" });
  await pool.query(
    `UPDATE contact_fields c SET display_order = o.pos FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos) WHERE c.id = o.id`,
    [ids]
  );
  res.json({ ok: true });
}));

// an answer's follow-up: picking it opens a field — detail_kind 'text' or 'letters_or_text'
// (asks "only letters?" and then gives one box per letter), or null for none
router.put("/admin/attribute-values/:id/detail", asyncHandler(async (req, res) => {
  const kind = req.body.detail_kind || null;
  if (kind && !["text", "letters_or_text"].includes(kind)) return res.status(400).json({ error: "invalid detail_kind" });
  const prompt = kind ? (req.body.detail_prompt || "").trim() || null : null;
  const required = req.body.detail_required !== false; // required unless the admin unticks it
  await pool.query(
    `UPDATE attribute_values SET detail_kind = $1, detail_prompt = $2, detail_required = $3 WHERE id = $4`,
    [kind, prompt, required, req.params.id]
  );
  res.json({ ok: true });
}));

// remove several answers at once — same rule as one: hidden if past reports picked it, else deleted
router.post("/admin/attribute-values/delete", asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: "ids is required" });
  await pool.query(
    `UPDATE attribute_values v SET hidden = true WHERE v.id = ANY($1::int[])
       AND EXISTS (SELECT 1 FROM report_attribute_values r WHERE r.value_id = v.id)`,
    [ids]
  );
  await pool.query(
    `DELETE FROM attribute_values v WHERE v.id = ANY($1::int[])
       AND NOT EXISTS (SELECT 1 FROM report_attribute_values r WHERE r.value_id = v.id)`,
    [ids]
  );
  await cleanConditions(pool);
  res.json({ ok: true });
}));

// a value already picked in past reports can't be deleted (those answers point at it), so it's
// hidden from new reports instead; an unused value is deleted outright
router.delete("/admin/attribute-values/:id", asyncHandler(async (req, res) => {
  const used = await pool.query(`SELECT 1 FROM report_attribute_values WHERE value_id = $1 LIMIT 1`, [req.params.id]);
  if (used.rows.length) {
    await pool.query(`UPDATE attribute_values SET hidden = true WHERE id = $1`, [req.params.id]);
    await cleanConditions(pool);
    return res.json({ ok: true, hidden: true });
  }
  await pool.query(`DELETE FROM attribute_values WHERE id = $1`, [req.params.id]);
  await cleanConditions(pool);
  res.json({ ok: true });
}));

// list every item together with its attribute/weight config — feeds the admin tree screen
router.get("/admin/items", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT i.id, i.name, i.sub_id, i.can_be_contained, i.can_have_nearby, i.can_contain_items, i.is_common_container,
            i.is_hidden, i.multi_unit, i.max_units, i.units_prompt, i.units_hint, i.units_extras,
            i.aliases, i.parent_item_id, i.ask_id, i.contents_max, i.nearby_max,
            cs.name AS sub_name, cm.id AS main_id, cm.name AS main_name
     FROM items i JOIN categories_sub cs ON cs.id = i.sub_id JOIN categories_main cm ON cm.id = cs.main_id
     ORDER BY cm.display_order, (cm.name = 'אחר'), cm.name, cs.display_order, (cs.name = 'אחר'), cs.name, i.display_order, (i.name = 'אחר'), i.name`
  );
  res.json(r.rows);
}));

// one item's questions for the admin editor — like the public endpoint, plus allow_other
router.get("/admin/items/:itemId/attributes", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT ${QUESTION_COLUMNS}, ia.display_order, ia.weight, ia.required, ia.allow_other, ia.conditions
     FROM item_attributes ia JOIN attributes a ON a.id = ia.attribute_id
     WHERE ia.item_id = $1 ORDER BY ia.display_order`,
    [req.params.itemId]
  );
  res.json(await attachValues(pool, r.rows));
}));

router.get("/admin/universal-attributes", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT ${QUESTION_COLUMNS}, ua.weight, ua.display_order, ua.required, ua.allow_other, ua.conditions
     FROM universal_attributes ua JOIN attributes a ON a.id = ua.attribute_id
     ORDER BY ua.display_order`
  );
  res.json(await attachValues(pool, r.rows));
}));

// ---- category management ----

router.get("/admin/categories", asyncHandler(async (req, res) => {
  const mains = await pool.query(`SELECT id, name FROM categories_main ORDER BY display_order, (name = 'אחר'), name`);
  const subs = await pool.query(`SELECT id, main_id, name FROM categories_sub ORDER BY display_order, (name = 'אחר'), name`);
  res.json(mains.rows.map((m) => ({ ...m, subs: subs.rows.filter((s) => s.main_id === m.id) })));
}));

// the order of the main categories, of the sub-categories inside one and of the items inside those —
// both here and in the report form
async function saveOrder(table, ids) {
  await pool.query(
    `UPDATE ${table} t SET display_order = o.pos
     FROM unnest($1::int[]) WITH ORDINALITY AS o(id, pos) WHERE t.id = o.id`,
    [ids]
  );
}
for (const [path, table] of [["categories", "categories_main"], ["subcategories", "categories_sub"], ["items", "items"]]) {
  router.put(`/admin/${path}-order`, asyncHandler(async (req, res) => {
    if (!Array.isArray(req.body.ids)) return res.status(400).json({ error: "ids is required" });
    await saveOrder(table, req.body.ids);
    res.json({ ok: true });
  }));
}

// the place for a row joining a list: the end, or just before a closing "אחר..." (which moves down one)
async function placeAtEnd(db, table, parentId) {
  const parent = table === "items" ? "sub_id" : "main_id";
  const last = (await db.query(
    `SELECT id, name, display_order FROM ${table} WHERE ${parent} = $1 ORDER BY display_order DESC, id DESC LIMIT 1`,
    [parentId]
  )).rows[0];
  if (!last) return 1;
  if (!last.name.startsWith("אחר")) return last.display_order + 1;
  await db.query(`UPDATE ${table} SET display_order = display_order + 1 WHERE id = $1`, [last.id]);
  return last.display_order;
}

// move an item to a different (existing) sub-category
router.put("/admin/items/:id/category", asyncHandler(async (req, res) => {
  const { sub_id } = req.body;
  if (!sub_id) return res.status(400).json({ error: "sub_id is required" });
  const found = await inTransaction(async (db) => {
    const it = (await db.query(`SELECT sub_id FROM items WHERE id = $1`, [req.params.id])).rows[0];
    if (it && it.sub_id !== Number(sub_id)) {
      const pos = await placeAtEnd(db, "items", sub_id);
      // its sub-items come along; it leaves the item it was under, if any
      await db.query(`UPDATE items SET sub_id = $1, display_order = $2, parent_item_id = NULL WHERE id = $3`, [sub_id, pos, req.params.id]);
      await db.query(
        `WITH RECURSIVE under AS (
           SELECT id FROM items WHERE parent_item_id = $2 UNION SELECT i.id FROM items i JOIN under u ON i.parent_item_id = u.id
         ) UPDATE items SET sub_id = $1, display_order = $3 WHERE id IN (SELECT id FROM under)`,
        [sub_id, req.params.id, pos]
      );
    }
    return !!it;
  });
  if (!found) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

const taken = (e) => e.code === "23505"; // the name is already in use
const NO_CATEGORY = "ללא קטגוריה"; // where the items of a deleted category wait

// a new main category (just before a closing "אחר"). It starts with one sub-category of the same name,
// because every item belongs to a sub-category
async function createMain(db, name) {
  const last = (await db.query(`SELECT id, name, display_order FROM categories_main ORDER BY display_order DESC, id DESC LIMIT 1`)).rows[0];
  const beforeOther = last?.name.startsWith("אחר");
  if (beforeOther) await db.query(`UPDATE categories_main SET display_order = display_order + 1 WHERE id = $1`, [last.id]);
  const pos = last ? last.display_order + (beforeOther ? 0 : 1) : 1;
  const { id } = (await db.query(`INSERT INTO categories_main (name, display_order) VALUES ($1, $2) RETURNING id`, [name, pos])).rows[0];
  await db.query(`INSERT INTO categories_sub (main_id, name, display_order) VALUES ($1, $2, 1)`, [id, name]);
  return id;
}

router.post("/admin/categories", asyncHandler(async (req, res) => {
  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  try {
    res.status(201).json({ id: await inTransaction((db) => createMain(db, name)) });
  } catch (e) {
    if (taken(e)) return res.status(409).json({ error: "name taken" });
    throw e;
  }
}));

// rename a main category (and its only sub-category, when both had the same name) or a sub-category
router.put("/admin/categories/:id/name", asyncHandler(async (req, res) => {
  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  try {
    await inTransaction(async (db) => {
      await db.query(
        `UPDATE categories_sub s SET name = $1 FROM categories_main m
         WHERE m.id = $2 AND s.main_id = m.id AND s.name = m.name
           AND (SELECT COUNT(*) FROM categories_sub WHERE main_id = m.id) = 1`,
        [name, req.params.id]
      );
      await db.query(`UPDATE categories_main SET name = $1 WHERE id = $2`, [name, req.params.id]);
    });
  } catch (e) {
    if (taken(e)) return res.status(409).json({ error: "name taken" });
    throw e;
  }
  res.json({ ok: true });
}));

router.put("/admin/subcategories/:id/name", asyncHandler(async (req, res) => {
  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  try {
    await pool.query(`UPDATE categories_sub SET name = $1 WHERE id = $2`, [name, req.params.id]);
  } catch (e) {
    if (taken(e)) return res.status(409).json({ error: "name taken" });
    throw e;
  }
  res.json({ ok: true });
}));

// delete a main category. Its items (hidden ones too) are kept: they move to "ללא קטגוריה"
router.post("/admin/categories/:id/delete", asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const done = await inTransaction(async (db) => {
    const cat = (await db.query(`SELECT name FROM categories_main WHERE id = $1`, [id])).rows[0];
    if (!cat) return 404;
    const items = (await db.query(
      `SELECT i.id FROM items i JOIN categories_sub s ON s.id = i.sub_id WHERE s.main_id = $1 ORDER BY s.display_order, i.display_order, i.id`, [id]
    )).rows.map((r) => r.id);
    if (items.length) {
      if (cat.name === NO_CATEGORY) return 409;
      const main = (await db.query(`SELECT id FROM categories_main WHERE name = $1`, [NO_CATEGORY])).rows[0]?.id ?? await createMain(db, NO_CATEGORY);
      const sub = (await db.query(`SELECT id FROM categories_sub WHERE main_id = $1 ORDER BY id LIMIT 1`, [main])).rows[0].id;
      await db.query(
        `UPDATE items i SET sub_id = $1, display_order = o.pos + (SELECT COALESCE(MAX(display_order), 0) FROM items WHERE sub_id = $1)
         FROM unnest($2::int[]) WITH ORDINALITY AS o(id, pos) WHERE i.id = o.id`,
        [sub, items]
      );
    }
    await db.query(`DELETE FROM categories_sub WHERE main_id = $1`, [id]);
    await db.query(`DELETE FROM categories_main WHERE id = $1`, [id]);
    return 200;
  });
  res.status(done).json(done === 200 ? { ok: true } : { error: done === 404 ? "not found" : "category has items" });
}));

// add a new sub-category under an existing main category: at the end, or just before "אחר" when that's last
router.post("/admin/categories/:mainId/subs", asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: "name is required" });
  const created = await inTransaction(async (db) => {
    const exists = await db.query(`SELECT 1 FROM categories_sub WHERE main_id = $1 AND name = $2`, [req.params.mainId, name]);
    if (exists.rows.length) return null;
    const pos = await placeAtEnd(db, "categories_sub", req.params.mainId);
    const r = await db.query(
      `INSERT INTO categories_sub (main_id, name, display_order) VALUES ($1,$2,$3)
       ON CONFLICT (main_id, name) DO NOTHING RETURNING id`,
      [req.params.mainId, name, pos]
    );
    return r.rows[0];
  });
  res.status(201).json(created || {});
}));

// add a brand-new item directly to the catalog: in a sub-category (sub_id), or under another item
// (parent_item_id), which it starts as a copy of: same category, settings and questions
router.post("/admin/items", asyncHandler(async (req, res) => {
  const { sub_id, parent_item_id, can_be_contained = true, can_have_nearby = true, can_contain_items = false } = req.body;
  const name = (req.body.name || "").trim();
  if ((!sub_id && !parent_item_id) || !name) return res.status(400).json({ error: "sub_id or parent_item_id, and name are required" });
  const newItemId = await inTransaction(async (db) => {
    const { id } = (await db.query(`SELECT COALESCE(MAX(id), 0) + 1 AS id FROM items`)).rows[0];
    if (!parent_item_id) {
      await db.query(
        `INSERT INTO items (id, sub_id, name, can_be_contained, can_have_nearby, can_contain_items, display_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, sub_id, name, can_be_contained, can_have_nearby, can_contain_items, await placeAtEnd(db, "items", sub_id)]
      );
      return id;
    }
    const parent = (await db.query(`SELECT id, sub_id FROM items WHERE id = $1`, [parent_item_id])).rows[0];
    if (!parent) return null;
    await db.query(
      `INSERT INTO items (id, sub_id, name, parent_item_id, display_order, can_be_contained, can_have_nearby, can_contain_items,
                          multi_unit, max_units, units_prompt, units_hint, units_extras, ask_id, contents_max, nearby_max)
       SELECT $1, sub_id, $2, id, $3, can_be_contained, can_have_nearby, can_contain_items,
              multi_unit, max_units, units_prompt, units_hint, units_extras, ask_id, contents_max, nearby_max
       FROM items WHERE id = $4`,
      [id, name, await placeAtEnd(db, "items", parent.sub_id), parent.id]
    );
    await copyQuestions(db, parent.id, id);
    return id;
  });
  if (!newItemId) return res.status(404).json({ error: "parent item not found" });
  res.status(201).json({ id: newItemId });
}));

// the item's other names, in order (all of them at once)
router.put("/admin/items/:id/aliases", asyncHandler(async (req, res) => {
  const aliases = cleanList(req.body.aliases);
  const r = await pool.query(`UPDATE items SET aliases = $1::text[] WHERE id = $2 RETURNING id`, [aliases, req.params.id]);
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ aliases });
}));

router.put("/admin/items/:id/name", asyncHandler(async (req, res) => {
  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  const r = await pool.query(`UPDATE items SET name = $1 WHERE id = $2 RETURNING id`, [name, req.params.id]);
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// "delete" an item: hidden from every list (catalog, search, admin tree, containers list) but
// past reports keep pointing at it and showing its name. Restorable.
router.put("/admin/items/:id/hidden", asyncHandler(async (req, res) => {
  const r = await pool.query(`UPDATE items SET is_hidden = $1 WHERE id = $2 RETURNING id`, [!!req.body.hidden, req.params.id]);
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// delete a sub-category. One that still has items needs move_to_sub_id: its items (hidden ones
// too) move there first, so nothing is lost; otherwise 409 with the item count.
router.post("/admin/categories/subs/:id/delete", asyncHandler(async (req, res) => {
  const { move_to_sub_id } = req.body;
  const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM items WHERE sub_id = $1`, [req.params.id])).rows[0].n;
  if (n && !move_to_sub_id) return res.status(409).json({ error: "sub-category has items", count: n });
  if (n && Number(move_to_sub_id) === Number(req.params.id)) return res.status(400).json({ error: "cannot move items into the deleted sub-category" });
  await inTransaction(async (db) => {
    // the moved items keep their order, after the ones already there
    if (n) await db.query(
      `UPDATE items SET sub_id = $1, display_order = display_order + (SELECT COALESCE(MAX(display_order), 0) FROM items WHERE sub_id = $1)
       WHERE sub_id = $2`,
      [move_to_sub_id, req.params.id]
    );
    await db.query(`DELETE FROM categories_sub WHERE id = $1`, [req.params.id]);
  });
  res.json({ ok: true, moved: n });
}));

// ---- each item's own "בתוך מה היה?" list: the items a reporter can pick as "it was inside this" ----

router.get("/admin/items/:id/containers", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT i.id, i.name, i.is_hidden FROM item_containers ic JOIN items i ON i.id = ic.container_item_id
     WHERE ic.item_id = $1 ORDER BY ic.display_order, i.name`,
    [req.params.id]
  );
  res.json(r.rows);
}));

// replace an item's whole list (adds, removals and order in one go): item_ids in display order
router.put("/admin/items/:id/containers", asyncHandler(async (req, res) => {
  const ids = (req.body.item_ids || []).map(Number).filter((x) => Number.isInteger(x) && x !== Number(req.params.id));
  await inTransaction(async (db) => {
    await db.query(`DELETE FROM item_containers WHERE item_id = $1`, [req.params.id]);
    await db.query(
      `INSERT INTO item_containers (item_id, container_item_id, display_order)
       SELECT $1, o.id, o.pos FROM unnest($2::int[]) WITH ORDINALITY AS o(id, pos)
       ON CONFLICT DO NOTHING`,
      [req.params.id, ids]
    );
  });
  res.json({ ok: true });
}));

// per-item flags: whether to ask "was this inside something?" / "anything found nearby?"
router.put("/admin/items/:id/flags", asyncHandler(async (req, res) => {
  const { can_be_contained, can_have_nearby, can_contain_items, is_common_container, multi_unit } = req.body;
  // units_prompt: the admin's wording for the "how many?" question; "" clears it
  const unitsPrompt = req.body.units_prompt === undefined ? undefined : (req.body.units_prompt || "").trim();
  // units_hint: the note under that question ("יש לתאר כל … בנפרד"); "" clears it
  const unitsHint = req.body.units_hint === undefined ? undefined : (req.body.units_hint || "").trim();
  // units_extras: the "how many?" answers besides the numbers ("יותר מ-5", "לא ידוע"), in order
  const unitsExtras = Array.isArray(req.body.units_extras)
    ? [...new Set(req.body.units_extras.map((x) => String(x).trim()).filter(Boolean))].slice(0, 10)
    : null;
  const count = (v) => (v == null ? null : Math.max(1, Math.min(20, Number(v) || 1)));
  const maxUnits = req.body.max_units == null ? null : Math.max(2, Math.min(20, Number(req.body.max_units) || 2));
  const r = await pool.query(
    `UPDATE items SET
       can_be_contained    = COALESCE($1, can_be_contained),
       can_have_nearby     = COALESCE($2, can_have_nearby),
       can_contain_items   = COALESCE($3, can_contain_items),
       -- newly added to the "בתוך מה היה?" list -> goes last
       container_order     = CASE WHEN $4 AND NOT is_common_container
                               THEN (SELECT COALESCE(MAX(container_order), 0) + 1 FROM items WHERE is_common_container)
                               ELSE container_order END,
       is_common_container = COALESCE($4, is_common_container),
       multi_unit          = COALESCE($6, multi_unit),
       max_units           = COALESCE($7, max_units),
       units_prompt        = CASE WHEN $8::boolean THEN NULLIF($9, '') ELSE units_prompt END,
       units_hint          = CASE WHEN $10::boolean THEN NULLIF($11, '') ELSE units_hint END,
       units_extras        = COALESCE($12::text[], units_extras),
       ask_id              = COALESCE($13, ask_id),
       contents_max        = COALESCE($14, contents_max),
       nearby_max          = COALESCE($15, nearby_max)
     WHERE id = $5 RETURNING id, can_be_contained, can_have_nearby, can_contain_items, is_common_container, multi_unit, max_units, units_prompt, units_hint, units_extras, ask_id, contents_max, nearby_max`,
    [can_be_contained, can_have_nearby, can_contain_items, is_common_container, req.params.id, multi_unit, maxUnits, unitsPrompt !== undefined, unitsPrompt ?? null, unitsHint !== undefined, unitsHint ?? null, unitsExtras,
      req.body.ask_id, count(req.body.contents_max), count(req.body.nearby_max)]
  );
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json(r.rows[0]);
}));

// ---- "אחר" review: free-text answers reporters typed instead of picking a listed value ----

// grouped by attribute + normalized text, so repeated phrasings stand out
router.get("/admin/other-answers", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT rav.attribute_id, a.name AS attribute_name, a.scope,
            (SELECT string_agg(i.name, ', ') FROM item_attributes ia JOIN items i ON i.id = ia.item_id
             WHERE ia.attribute_id = rav.attribute_id) AS item_name,
            trim(rav.free_text) AS text, COUNT(*) AS count,
            MAX(rav.id) AS sample_id
     FROM report_attribute_values rav
     JOIN attributes a ON a.id = rav.attribute_id
     WHERE rav.value_id IS NULL AND rav.free_text IS NOT NULL AND trim(rav.free_text) <> ''
       AND a.input_type IN ('single','multi')
     GROUP BY rav.attribute_id, a.name, a.scope, trim(rav.free_text)
     ORDER BY count DESC, attribute_name`
  );
  const attrIds = [...new Set(r.rows.map((row) => row.attribute_id))];
  const values = await pool.query(
    `SELECT attribute_id, id, value FROM attribute_values WHERE attribute_id = ANY($1::int[]) ORDER BY (value LIKE 'אחר%'), display_order`,
    [attrIds]
  );
  res.json(
    r.rows.map((row) => ({
      ...row,
      values: values.rows.filter((v) => v.attribute_id === row.attribute_id).map((v) => ({ id: v.id, value: v.value })),
    }))
  );
}));

// promote a grouped "אחר" text to a real, selectable attribute value
router.post("/admin/other-answers/promote", asyncHandler(async (req, res) => {
  const { attribute_id, text, retroactive } = req.body;
  if (!attribute_id || !text) return res.status(400).json({ error: "attribute_id and text are required" });
  if (isOtherText(text)) return res.status(400).json({ error: "\"אחר\" אינו תשובה רגילה" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let r = await client.query(
      `INSERT INTO attribute_values (attribute_id, value, display_order)
       VALUES ($1, $2, (SELECT COALESCE(MAX(display_order)+1,0) FROM attribute_values WHERE attribute_id = $1))
       ON CONFLICT (attribute_id, value) DO UPDATE SET hidden = false RETURNING id`,
      [attribute_id, text]
    );
    const valueId = r.rows[0].id;

    let updated = 0;
    if (retroactive) {
      const upd = await client.query(
        `UPDATE report_attribute_values SET value_id = $1, free_text = NULL
         WHERE attribute_id = $2 AND value_id IS NULL AND trim(free_text) = $3
         RETURNING id`,
        [valueId, attribute_id, text]
      );
      updated = upd.rowCount;
    }

    await client.query("COMMIT");
    res.status(201).json({ value_id: valueId, retroactively_updated: updated });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    res.status(500).json({ error: "failed to promote value" });
  } finally {
    client.release();
  }
}));

// reject a grouped "אחר" text — instead of adding it as a new value, re-point every report that
// used it to an existing, already-listed value for the same attribute
router.post("/admin/other-answers/reassign", asyncHandler(async (req, res) => {
  const { attribute_id, text, value_id } = req.body;
  if (!attribute_id || !text || !value_id) {
    return res.status(400).json({ error: "attribute_id, text and value_id are required" });
  }
  const owns = await pool.query(`SELECT 1 FROM attribute_values WHERE id = $1 AND attribute_id = $2`, [value_id, attribute_id]);
  if (!owns.rows.length) return res.status(400).json({ error: "value_id does not belong to attribute_id" });

  const upd = await pool.query(
    `UPDATE report_attribute_values SET value_id = $1, free_text = NULL
     WHERE attribute_id = $2 AND value_id IS NULL AND trim(free_text) = $3
     RETURNING id`,
    [value_id, attribute_id, text]
  );
  res.json({ updated: upd.rowCount });
}));

// ---- "אחר" item review: reports where the reporter couldn't find their item at all and typed
// free text instead (items.is_other_placeholder). An admin either reassigns the report to an
// existing item, or approves it by creating a new catalog item (in the category they pick) and
// reassigning the report to it — either way the report leaves this list once its item_id changes.

router.get("/admin/other-items", asyncHandler(async (req, res) => {
  const r = await pool.query(
    `SELECT r.id AS report_id, r.type, r.other_item_text, r.created_at
     FROM reports r
     JOIN items i ON i.id = r.item_id
     WHERE i.is_other_placeholder = true
       AND r.other_item_text IS NOT NULL AND trim(r.other_item_text) <> ''
     ORDER BY r.created_at`
  );
  res.json(r.rows);
}));

// reassign the report to an existing catalog item
router.post("/admin/other-items/:reportId/reassign", asyncHandler(async (req, res) => {
  const { item_id } = req.body;
  if (!item_id) return res.status(400).json({ error: "item_id is required" });
  const r = await pool.query(`UPDATE reports SET item_id = $1 WHERE id = $2 RETURNING id`, [item_id, req.params.reportId]);
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
}));

// approve: create a new catalog item in the chosen sub-category from the reporter's free text,
// then reassign the report to it
router.post("/admin/other-items/:reportId/approve", asyncHandler(async (req, res) => {
  const { sub_id, name } = req.body;
  if (!sub_id || !name) return res.status(400).json({ error: "sub_id and name are required" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const idR = await client.query(`SELECT COALESCE(MAX(id), 0) + 1 AS id FROM items`);
    const newItemId = idR.rows[0].id;
    await client.query(
      `INSERT INTO items (id, sub_id, name, can_be_contained, can_have_nearby, can_contain_items, display_order)
       VALUES ($1,$2,$3,true,true,false,$4)`,
      [newItemId, sub_id, name, await placeAtEnd(client, "items", sub_id)]
    );
    const r = await client.query(`UPDATE reports SET item_id = $1 WHERE id = $2 RETURNING id`, [newItemId, req.params.reportId]);
    if (!r.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "not found" });
    }
    await client.query("COMMIT");
    res.status(201).json({ item_id: newItemId });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    res.status(500).json({ error: "failed to approve item" });
  } finally {
    client.release();
  }
}));

module.exports = router;
