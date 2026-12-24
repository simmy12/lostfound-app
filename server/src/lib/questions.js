// Loads the answer list of each question — and, under each answer, its follow-up questions (asked
// only when that answer is picked, to any depth) with their own answer lists. Shared by the
// public catalog endpoints and the admin editor so both see the same shape:
//   question.values = [{ id, value, pin, detail_kind, detail_prompt, followups: [question...] }]
// A follow-up question carries required / allow_other / weight from its own followup_* columns.

// a question with sort_alpha lists its answers alphabetically, except answers the admin pinned to
// the start or the end (e.g. "לא ידוע" last) — those keep their dragged order among themselves.
// Without sort_alpha the dragged order is used as is.
const collator = new Intl.Collator("he", { numeric: true, sensitivity: "base" });
const PIN_RANK = { start: 0, end: 2 };

function ordered(rows) {
  if (!rows.length || !rows[0].sort_alpha) return rows;
  const rank = (v) => PIN_RANK[v.pin] ?? 1;
  return [...rows].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? collator.compare(a.value, b.value) : 0));
}

async function valuesOf(db, attrIds) {
  if (!attrIds.length) return [];
  const r = await db.query(
    `SELECT v.attribute_id, v.id, v.value, v.pin, v.detail_kind, v.detail_prompt, v.detail_required, a.sort_alpha
     FROM attribute_values v JOIN attributes a ON a.id = v.attribute_id
     WHERE v.attribute_id = ANY($1::int[]) AND NOT v.hidden ORDER BY (v.value LIKE 'אחר%'), v.display_order`,
    [attrIds]
  );
  const byAttr = new Map();
  for (const row of r.rows) {
    if (!byAttr.has(row.attribute_id)) byAttr.set(row.attribute_id, []);
    byAttr.get(row.attribute_id).push(row);
  }
  return [...byAttr.values()].flatMap(ordered);
}

// the columns every endpoint returns for a question (attributes joined as "a")
const QUESTION_COLUMNS = `a.id, a.name, a.input_type, a.max_select, a.is_city, a.sort_alpha, a.other_position,
  a.hint, a.is_dropdown, a.is_busline, a.line_of`;

async function attachValues(db, attrs) {
  if (!attrs.length) return [];
  const values = await valuesOf(db, attrs.map((a) => a.id));
  const fuR = values.length
    ? await db.query(
        `SELECT ${QUESTION_COLUMNS}, a.parent_value_id, a.followup_order,
                a.followup_required AS required, a.followup_allow_other AS allow_other, a.followup_weight AS weight
         FROM attributes a WHERE a.parent_value_id = ANY($1::int[]) ORDER BY a.followup_order, a.id`,
        [values.map((v) => v.id)]
      )
    : { rows: [] };
  const followups = await attachValues(db, fuR.rows); // a follow-up's answers may have follow-ups too
  const shape = (v) => ({ id: v.id, value: v.value, pin: v.pin, detail_kind: v.detail_kind, detail_prompt: v.detail_prompt, detail_required: v.detail_required });
  return attrs.map((a) => ({
    ...a,
    values: values
      .filter((v) => v.attribute_id === a.id)
      .map((v) => ({ ...shape(v), followups: followups.filter((f) => f.parent_value_id === v.id) })),
  }));
}

module.exports = { attachValues, QUESTION_COLUMNS };
