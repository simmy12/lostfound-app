// The side list: every category, and inside it its items. A small + adds an item to a category, a
// trash deletes, and items that have sub-items open to show them.
import { useState } from "react";
import { api } from "../api";
import { ask, askFor, tell } from "../dialog";
import { Chevron, PlusButton, TrashButton, itemMatches } from "./ui";

export const nameTaken = (e) => /^409/.test(e.message);

export async function addCategory(reload) {
  const r = await askFor("קטגוריה חדשה", { placeholder: "שם הקטגוריה" });
  if (!r) return null;
  try {
    const { id } = await api.adminAddCategory(r.text);
    await reload();
    return id;
  } catch (e) {
    tell(nameTaken(e) ? "קטגוריה בשם הזה כבר קיימת." : "השמירה נכשלה, נסו שוב.");
    return null;
  }
}

export async function deleteCategory(cat, hasItems, reload) {
  const note = hasItems ? 'הפריטים שבה לא יימחקו. הם יעברו ל"ללא קטגוריה".' : "";
  if (!(await ask(`האם אתה בטוח שברצונך למחוק את הקטגוריה "${cat.name}"?`, { note }))) return;
  try { await api.adminDeleteCategory(cat.id); }
  catch (e) { tell(nameTaken(e) ? "יש כאן עדיין פריטים. קודם מעבירים אותם לקטגוריה אחרת." : "המחיקה נכשלה, נסו שוב."); }
  await reload();
}

export async function hideItem(item, after) {
  if (!(await ask(`האם אתה בטוח שברצונך למחוק את הפריט "${item.name}"?`, { note: 'דיווחים קודמים עליו יישארו. אפשר להחזיר אותו מתוך "פריטים מוסתרים".' }))) return;
  try { await api.adminSetItemHidden(item.id, true); } catch { return tell("המחיקה נכשלה, נסו שוב."); }
  after();
}

export function ItemList({ categories, items, selectedId, search, onSelect, reload, onHidden }) {
  const [openMains, setOpenMains] = useState(new Set());
  const [openItems, setOpenItems] = useState(new Set());
  const q = search.trim();
  const selected = items.find((it) => it.id === selectedId);
  const flip = (set, id) => set((old) => { const n = new Set(old); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function addItem(cat) {
    const r = await askFor(`פריט חדש ב${cat.name}`, { placeholder: "שם הפריט", choices: cat.subs, choiceLabel: "תת קטגוריה" });
    if (!r) return;
    try {
      let subId = r.choice;
      if (!subId) subId = (await api.adminAddSubcategory(cat.id, cat.name)).id; // a category emptied of its sub-categories
      const { id } = await api.adminCreateItem({ sub_id: subId, name: r.text });
      setOpenMains((old) => new Set(old).add(cat.id));
      await reload();
      onSelect(id);
    } catch { tell("השמירה נכשלה, נסו שוב."); }
  }

  const row = (it, depth, toggle) => (
    <div className="kid-row" key={it.id} style={{ paddingInlineStart: depth * 18 }}>
      {toggle || <span className="kid-gap" />}
      <button type="button" title={it.name} className={"adm-kid" + (selectedId === it.id ? " on" : "")} onClick={() => onSelect(it.id)}>{it.name}</button>
      <TrashButton className="kid-trash" label={`מחיקת הפריט ${it.name}`} onClick={() => hideItem(it, () => onHidden(it))} />
    </div>
  );
  // the parents of the selected item stay open, so it is always in view
  const above = new Set();
  for (let up = selected; up?.parent_item_id && !above.has(up.parent_item_id);) {
    const parentId = up.parent_item_id;
    above.add(parentId);
    up = items.find((it) => it.id === parentId);
  }
  function branch(list, parentId, depth) {
    const here = new Set(list.map((it) => it.id));
    return list.filter((it) => (here.has(it.parent_item_id) ? it.parent_item_id : null) === parentId).flatMap((it) => {
      if (!list.some((x) => x.parent_item_id === it.id)) return [row(it, depth)];
      const open = openItems.has(it.id) || above.has(it.id);
      return [
        row(it, depth, <button type="button" className="kid-gap" aria-expanded={open} aria-label={`תתי קטגוריות של ${it.name}`} onClick={() => flip(setOpenItems, it.id)}><Chevron open={open} /></button>),
        ...(open ? branch(list, it.id, depth + 1) : []),
      ];
    });
  }

  const groups = categories.map((cat) => {
    const subs = new Map(cat.subs.map((s, i) => [s.id, i]));
    const list = items.filter((it) => !it.is_hidden && subs.has(it.sub_id) && (!q || itemMatches(it, q)))
      .sort((a, b) => subs.get(a.sub_id) - subs.get(b.sub_id));
    return { cat, list };
  }).filter((g) => !q || g.list.length);

  return (
    <div className="adm-tree">
      {groups.map(({ cat, list }) => {
        const open = !!q || openMains.has(cat.id);
        return (
          <div key={cat.id}>
            <div className="cat-row">
              <button type="button" className="adm-cat" aria-expanded={open} onClick={() => flip(setOpenMains, cat.id)}><Chevron open={open} /><span>{cat.name}</span></button>
              <PlusButton label={`הוספת פריט ל${cat.name}`} onClick={() => addItem(cat)} />
              <TrashButton label={`מחיקת הקטגוריה ${cat.name}`} onClick={() => deleteCategory(cat, items.some((it) => cat.subs.some((s) => s.id === it.sub_id)), reload)} />
            </div>
            {open && (
              <div className="adm-kids">
                {q ? list.map((it) => row(it, 0)) : branch(list, null, 0)}
                {!list.length && <span className="muted" style={{ padding: "4px 24px" }}>אין פריטים</span>}
              </div>
            )}
          </div>
        );
      })}
      {q && !groups.length && <p className="muted" style={{ padding: 8 }}>לא נמצא פריט בשם הזה.</p>}
    </div>
  );
}
