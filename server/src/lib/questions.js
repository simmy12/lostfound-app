// Loads the answer list of each question — and, under each answer, its follow-up questions (asked
// only when that answer is picked, one level deep) with their own answer lists. Shared by the
// public catalog endpoints and the admin editor so both see the same shape:
//   question.values = [{ id, value, detail_kind, detail_prompt, followups: [question...] }]
// A follow-up question carries required / allow_other / weight from its own followup_* columns.

async function valuesOf(db, attrIds) {
  if (!attrIds.length) return [];
  const r = await db.query(
    `SELECT attribute_id, id, value, detail_kind, detail_prompt, detail_required FROM attribute_values
     WHERE attribute_id = ANY($1::int[]) AND NOT hidden ORDER BY (value LIKE 'אחר%'), display_order`,
    [attrIds]
  );
  return r.rows;
}

async function attachValues(db, attrs) {
  const values = await valuesOf(db, attrs.map((a) => a.id));
  const fuR = values.length
    ? await db.query(
        `SELECT id, name, input_type, max_select, is_city, parent_value_id,
                followup_required AS required, followup_allow_other AS allow_other, followup_weight AS weight
         FROM attributes WHERE parent_value_id = ANY($1::int[]) ORDER BY followup_order, id`,
        [values.map((v) => v.id)]
      )
    : { rows: [] };
  const fuValues = await valuesOf(db, fuR.rows.map((f) => f.id));
  const shape = (v) => ({ id: v.id, value: v.value, detail_kind: v.detail_kind, detail_prompt: v.detail_prompt, detail_required: v.detail_required });
  const followups = fuR.rows.map((f) => ({ ...f, values: fuValues.filter((v) => v.attribute_id === f.id).map(shape) }));
  return attrs.map((a) => ({
    ...a,
    values: values
      .filter((v) => v.attribute_id === a.id)
      .map((v) => ({ ...shape(v), followups: followups.filter((f) => f.parent_value_id === v.id) })),
  }));
}

module.exports = { attachValues };
