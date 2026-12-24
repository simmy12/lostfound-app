// The report form's settings the admin can change ("נוסחים וסדר", "הגדרות וגיבוי"). The defaults live
// here; the server stores only what was changed.

// the form's groups: "item" fills two steps (choosing the item, then its details)
export const GROUPS = {
  item: "הפריט (מה נאבד / נמצא)",
  where: "מתי ואיפה",
  contact: "פרטים אישיים",
};
// the parts of the item's details step
export const BLOCKS = {
  inside: "האם הפריט היה בתוך משהו",
  units: "כמות ותיאור הפריט (המאפיינים)",
  id: "פרטים מזהים",
  contains: "מה היה בתוך הפריט",
  near: "פריטים בסמוך",
};

const DEFAULTS = {
  group_order: Object.keys(GROUPS),
  block_order: Object.keys(BLOCKS),
  describe_up_to: 3, // ask for a description of each item that was inside, when there are up to this many
  inside_detail: [], // item ids that get all their questions when they were in the same bag as the reported item
};

// a stored order, without parts that no longer exist and with new ones at the end
const fullOrder = (saved, all) => {
  const known = (Array.isArray(saved) ? saved : []).filter((k) => k in all);
  return [...new Set([...known, ...Object.keys(all)])];
};

export function withDefaults(saved = {}) {
  const s = { ...DEFAULTS, ...saved };
  return { ...s, group_order: fullOrder(s.group_order, GROUPS), block_order: fullOrder(s.block_order, BLOCKS) };
}
