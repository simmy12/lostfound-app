// "Show this question only if…" — see server/src/lib/conditions.js for the stored shape.
// Which of `attrs` are showing, given the answers so far: a hidden question's answers don't count,
// so a question that depends on a hidden one is hidden too (worked out until nothing changes).

export function pickedIn(answer) {
  const ids = new Set(answer?.value_ids || []);
  if (answer?.value_id != null) ids.add(answer.value_id);
  return ids;
}

function holds(conditions, answers, visible) {
  if (!conditions?.rules?.length) return true;
  const results = conditions.rules.map((r) => {
    const picked = visible.has(r.attribute_id) ? pickedIn(answers[r.attribute_id]) : new Set();
    const any = r.value_ids.some((v) => picked.has(v));
    return r.negate ? !any : any;
  });
  return conditions.mode === "any" ? results.some(Boolean) : results.every(Boolean);
}

export function visibleIds(attrs, answers) {
  let visible = new Set(attrs.map((a) => a.id));
  for (let round = 0; round < 10; round++) {
    const next = new Set(attrs.filter((a) => holds(a.conditions, answers, visible)).map((a) => a.id));
    if (next.size === visible.size && [...next].every((id) => visible.has(id))) return next;
    visible = next;
  }
  return visible;
}

export const shownOf = (attrs, answers) => {
  const v = visibleIds(attrs, answers);
  return attrs.filter((a) => v.has(a.id));
};

// "סוג התחבורה = אוטובוס או רכבת, וגם שעה ≠ לילה" — for the admin screen
export function describeConditions(conditions, questions) {
  if (!conditions?.rules?.length) return "";
  const parts = conditions.rules.map((r) => {
    const q = questions.find((x) => x.id === r.attribute_id);
    const vals = r.value_ids.map((id) => q?.values?.find((v) => v.id === id)?.value || "?");
    return `${q?.name || "שאלה שנמחקה"} ${r.negate ? "≠" : "="} ${vals.join(" או ")}`;
  });
  return parts.join(conditions.mode === "any" ? ", או " : ", וגם ");
}
