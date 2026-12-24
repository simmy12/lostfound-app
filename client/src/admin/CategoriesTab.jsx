// Everything about the categories in one place: names, order (also of the items), adding, deleting
import { useRef, useState } from "react";
import { api } from "../api";
import { ask, askFor, tell } from "../dialog";
import { addCategory, deleteCategory, hideItem, nameTaken } from "./ItemList";
import { placeName } from "./ItemPage";
import { Chevron, InlineEdit, PlusButton, TrashButton, usePointerSort } from "./ui";

// One sortable list: drag by the handle, or the arrows. inside(row) is what a row opens to (null =
// nothing to open); buttons(row) are its extra buttons; onRename returns false when refused.
function OrderList({ rows, group, onReorder, onRename, buttons, inside = () => null }) {
  const { shown, startDrag, dragId } = usePointerSort(rows, group, onReorder);
  const [openId, setOpenId] = useState(null);
  const [naming, setNaming] = useState(null);
  function step(i, by) {
    const next = [...rows];
    next.splice(i + by, 0, next.splice(i, 1)[0]);
    onReorder(next);
  }
  return shown.map((r, i) => {
    const content = inside(r);
    const open = !!content && openId === r.id;
    return (
      <div key={r.id}>
        <div className={"adm-order-row" + (dragId === r.id ? " dragging" : "")} data-sort-group={group} data-sort-id={r.id}>
          <span className="drag-handle" title="גרירה לשינוי הסדר" onPointerDown={(e) => startDrag(e, r)}>⠿</span>
          {content
            ? <button type="button" className="kid-gap" aria-expanded={open} aria-label={`פתיחת ${r.name}`} onClick={() => setOpenId(open ? null : r.id)}><Chevron open={open} /></button>
            : <span className="kid-gap" />}
          <span className="adm-order-name">
            {naming === r.id
              ? <InlineEdit initial={r.name} width={240} onCancel={() => setNaming(null)} onSave={async (text) => { if ((await onRename(r, text)) === false) return false; setNaming(null); }} />
              : <button type="button" className="q-name" title="לחיצה לשינוי השם" onClick={() => setNaming(r.id)}>{r.name} <span aria-hidden="true" className="muted">✎</span></button>}
          </span>
          {buttons(r)}
          <button type="button" className="adm-order-btn" aria-label={`להעלות את ${r.name}`} title="להעלות" disabled={i === 0} onClick={() => step(i, -1)}>↑</button>
          <button type="button" className="adm-order-btn" aria-label={`להוריד את ${r.name}`} title="להוריד" disabled={i === shown.length - 1} onClick={() => step(i, 1)}>↓</button>
        </div>
        {open && <div className="adm-order-in">{content}</div>}
      </div>
    );
  });
}

export function CategoriesTab({ categories, setCategories, items, setItems, reload }) {
  const saving = useRef(Promise.resolve()); // one save at a time, so quick moves are stored in the order they were made
  function save(send) {
    saving.current = saving.current.then(send).catch(async () => {
      tell("שמירת הסדר נכשלה, נסו שוב.");
      await reload().catch(() => {});
    });
  }
  const rename = (send) => async (row, text) => {
    try { await send(row.id, text); } catch (e) { await tell(nameTaken(e) ? "השם הזה כבר קיים." : "השמירה נכשלה, נסו שוב."); return false; }
    await reload();
  };

  async function addSub(cat) {
    const r = await askFor(`תת קטגוריה חדשה ב${cat.name}`, { placeholder: "שם תת הקטגוריה" });
    if (!r) return;
    try { await api.adminAddSubcategory(cat.id, r.text); } catch { tell("השמירה נכשלה, נסו שוב."); }
    reload();
  }
  async function deleteSub(cat, sub) {
    const count = items.filter((it) => it.sub_id === sub.id).length;
    let to;
    if (count) {
      const others = categories.flatMap((m) => m.subs.filter((s) => s.id !== sub.id).map((s) => ({ id: s.id, near: m.id === cat.id, name: placeName(m.name, s.name) }))).sort((a, b) => b.near - a.near);
      const r = await askFor(`מחיקת תת הקטגוריה "${sub.name}"`, { noText: true, choices: others, choiceLabel: "לאן להעביר", note: `יש בה ${count} פריטים. לאן להעביר אותם?`, yes: "העברה ומחיקה" });
      if (!r) return;
      to = r.choice;
    } else if (!(await ask(`האם אתה בטוח שברצונך למחוק את תת הקטגוריה "${sub.name}"?`))) return;
    try { await api.adminDeleteSubcategory(sub.id, to); } catch { tell("המחיקה נכשלה, נסו שוב."); }
    reload();
  }

  function saveItems(sub, next) {
    const queue = [...next];
    setItems((prev) => prev.map((it) => (it.sub_id === sub.id && !it.is_hidden ? queue.shift() : it)));
    save(() => api.adminReorderItems(next.map((it) => it.id)));
  }
  const itemsOf = (sub) => {
    const rows = items.filter((it) => it.sub_id === sub.id && !it.is_hidden);
    return rows.length ? (
      <OrderList
        rows={rows} group={"order-items-" + sub.id} onReorder={(next) => saveItems(sub, next)} onRename={rename(api.adminRenameItem)}
        buttons={(it) => <TrashButton label={`מחיקת הפריט ${it.name}`} onClick={() => hideItem(it, reload)} />}
      />
    ) : null;
  };
  const inside = (cat) => {
    if (!cat.subs.length) return null;
    // a single sub-category named like its category says nothing, so its items show right away
    if (cat.subs.length === 1 && cat.subs[0].name === cat.name) return itemsOf(cat.subs[0]);
    return (
      <OrderList
        rows={cat.subs} group={"order-subs-" + cat.id} inside={itemsOf} onRename={rename(api.adminRenameSubcategory)}
        onReorder={(subs) => { setCategories(categories.map((m) => (m.id === cat.id ? { ...m, subs } : m))); save(() => api.adminReorderSubcategories(subs.map((s) => s.id))); }}
        buttons={(sub) => <TrashButton label={`מחיקת ${sub.name}`} onClick={() => deleteSub(cat, sub)} />}
      />
    );
  };
  return (
    <div className="admin-panel">
      <div className="admin-panel-h">קטגוריות</div>
      <div className="admin-section">
        <p className="muted" style={{ marginTop: 0 }}>לחיצה על שם משנה אותו. לשינוי הסדר גוררים את ⠿ או לוחצים על החיצים. הסדר כאן הוא גם הסדר בטופס הדיווח.</p>
        <OrderList
          rows={categories} group="order-mains" inside={inside} onRename={rename(api.adminRenameCategory)}
          onReorder={(next) => { setCategories(next); save(() => api.adminReorderCategories(next.map((m) => m.id))); }}
          buttons={(cat) => (
            <>
              <PlusButton label={`הוספת תת קטגוריה ל${cat.name}`} onClick={() => addSub(cat)} />
              <TrashButton label={`מחיקת הקטגוריה ${cat.name}`} onClick={() => deleteCategory(cat, items.some((it) => cat.subs.some((s) => s.id === it.sub_id)), reload)} />
            </>
          )}
        />
        <button type="button" className="admin-add-btn" style={{ marginTop: 12 }} onClick={() => addCategory(reload)}>+ קטגוריה חדשה</button>
      </div>
    </div>
  );
}
