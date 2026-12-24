import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { UI_TEXTS } from "../uiTexts";
import { describeConditions } from "../conditions";

// 📌 cycles an answer's fixed place in a sorted list: none -> last -> first -> none
const NEXT_PIN = { "": "end", end: "start", start: null };

const INPUT_TYPE_LABEL = { single: "בחירה אחת", multi: "בחירה מרובה", text: "טקסט חופשי", number: "מספר", date: "תאריך", city: "עיר (מתוך רשימת היישובים)" };
const OTHER_VALUE_MSG = 'אין צורך להוסיף "אחר" כתשובה. כדי לאפשר למשתמש לבחור "אחר" ולפרט, סמנו את התיבה "אפשר אחר" בשאלה.';
const startsWithOther = (v) => v.trim().startsWith("אחר");

// question type select + (for multiple choice) the max number of answers; used when creating a
// question and when editing one
function TypePicker({ type, max, onChange }) {
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
      <select value={type} onChange={(e) => onChange(e.target.value, e.target.value === "city" ? 1 : Math.max(2, max || 2))} style={{ width: "auto" }} title="סוג השאלה">
        {Object.entries(INPUT_TYPE_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {type === "multi" && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, margin: 0, whiteSpace: "nowrap", fontSize: 13, width: "auto", flexShrink: 0 }}>
          עד
          <input
            type="number"
            min={2}
            value={max || 2}
            onChange={(e) => onChange(type, Math.max(2, Number(e.target.value) || 2))}
            style={{ width: 60 }}
            title="כמה תשובות אפשר לבחור לכל היותר"
          />
          תשובות
        </label>
      )}
      {type === "city" && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, margin: 0, whiteSpace: "nowrap", fontSize: 13, width: "auto", flexShrink: 0 }}>
          עד
          <select value={Math.min(3, Math.max(1, max || 1))} onChange={(e) => onChange("city", Number(e.target.value))} style={{ width: "auto" }} title="כמה ערים אפשר לכתוב">
            {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          ערים
        </label>
      )}
    </div>
  );
}

const isYesNoList = (values) => values.length === 2 && values.some((v) => v.value === "כן") && values.some((v) => v.value === "לא");

// Drag-to-reorder with pointer events (mouse and touch alike). Elements carry
// data-sort-group={group} data-sort-id={id}; the list reorders live as the pointer passes over
// another element of the same group and onReorder(newList) runs on release if the order changed.
// Pressing on a button/input inside an element doesn't start a drag.
function usePointerSort(list, group, onReorder, canMove = () => true) {
  const [dragList, setDragList] = useState(null);
  const [dragId, setDragId] = useState(null);

  function startDrag(e, item) {
    if (!canMove(item) || e.button > 0 || e.target.closest("button, input")) return;
    e.preventDefault();
    const original = list;
    let cur = original;
    let lastSwap = null; // just swapped with — ignored until the pointer leaves it, so items of different widths don't flip back and forth
    setDragId(item.id);
    setDragList(cur);

    const overIdAt = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(`[data-sort-group="${group}"]`);
      return el ? Number(el.dataset.sortId) : null;
    };
    const move = (ev) => {
      const overId = overIdAt(ev);
      if (overId !== lastSwap) lastSwap = null;
      if (!overId || overId === item.id || overId === lastSwap) return;
      const from = cur.findIndex((x) => x.id === item.id);
      const to = cur.findIndex((x) => x.id === overId);
      if (to < 0 || !canMove(cur[to])) return;
      const next = [...cur];
      next.splice(to, 0, next.splice(from, 1)[0]);
      cur = next;
      lastSwap = overId;
      setDragList(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDragId(null);
      setDragList(null);
      if (cur.some((x, i) => x.id !== original[i]?.id)) onReorder(cur);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return { shown: dragList || list, startDrag, dragId };
}

// small inline text editor: Enter saves, Esc cancels
function InlineEdit({ initial, onSave, onCancel, width = 140 }) {
  const [text, setText] = useState(initial);
  return (
    <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
      <input
        type="text"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave(text.trim());
          if (e.key === "Escape") onCancel();
        }}
        style={{ width, padding: "2px 6px", fontSize: 13 }}
      />
      <button type="button" className="btn btn-sm btn-pr" onClick={() => onSave(text.trim())}>שמור</button>
      <button type="button" className="btn btn-sm" onClick={onCancel}>ביטול</button>
    </span>
  );
}

// Follow-up questions of one answer: asked only when a reporter picks that answer (e.g.
// "תחבורה ציבורית" -> "איזו חברה?" + "איזה קו?"). Each is a full question card; every change saves
// right away and reloads the question list (onChanged).
function FollowupsEditor({ value, onChanged, onClose }) {
  const done = () => onChanged();
  const handlersFor = (fu) => ({
    onReload: done,
    onRename: (n) => api.adminRenameAttribute(fu.id, n).then(done),
    onSetType: (t, m) => api.adminSetAttributeType(fu.id, t, m).then(done),
    onSetRequired: (r) => api.adminSetFollowupSettings(fu.id, { required: r }).then(done),
    onSetAllowOther: (o) => api.adminSetFollowupSettings(fu.id, { allow_other: o }).then(done),
    onSetWeight: (w) => api.adminSetFollowupSettings(fu.id, { weight: w }).then(done),
    onAddValue: (v) => api.adminAddValue(fu.id, v).then(done),
    onDeleteValue: async (v) => {
      if (!window.confirm(`האם את/ה בטוח/ה שברצונך להסיר את התשובה "${v.value}"?`)) return;
      await api.adminDeleteValue(v.id);
      done();
    },
    onDeleteValues: async (vals) => {
      if (!window.confirm(`האם את/ה בטוח/ה שברצונך להסיר ${vals.length} תשובות?`)) return false;
      await api.adminDeleteValues(vals.map((v) => v.id));
      done();
      return true;
    },
    onSetValueDetail: (v, k, p, r) => api.adminSetValueDetail(v.id, k, p, r).then(done),
    onRenameValue: (v, t) => api.adminRenameValue(v.id, t).then(done),
    onReorderValues: (vals) => api.adminReorderValues(fu.id, vals.map((v) => v.id)).then(done),
    onCopyValues: (from) => api.adminCopyValues(fu.id, from).then((r) => { done(); return r.count; }),
    onDelete: async () => {
      if (!window.confirm(`למחוק את שאלת ההמשך "${fu.name}"?`)) return;
      await api.adminDeleteAttribute(fu.id);
      done();
    },
  });
  return (
    <div className="followups-editor">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <b>↳ שאלות המשך לתשובה "{value.value}"</b>
        <button className="btn btn-sm" onClick={onClose}>סגור</button>
      </div>
      <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>השאלות האלה יופיעו למשתמש רק אם יבחר בתשובה "{value.value}".</p>
      {(value.followups || []).map((fu) => <QuestionCard key={fu.id} attr={fu} {...handlersFor(fu)} />)}
      <NewAttributeForm submitLabel="+ הוסף שאלת המשך" onSubmit={({ payload }) => api.adminAddFollowup(value.id, payload).then(done)} />
    </div>
  );
}

// The "פרטי קשר" section of the report form: rename a field, change its type (text / phone /
// email — phone and email are validated), make it required, delete it (kept for past reports),
// drag to reorder, or add a new one.
function ContactFieldsPanel({ onClose }) {
  const [fields, setFields] = useState([]);
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState("text");
  const [editingId, setEditingId] = useState(null);
  const load = () => api.adminContactFields().then(setFields);
  useEffect(() => { load(); }, []);
  const { shown, startDrag, dragId } = usePointerSort(fields, "contact-fields", async (next) => {
    setFields(next);
    await api.adminReorderContactFields(next.map((x) => x.id));
  });
  const update = async (fl, patch) => { await api.adminUpdateContactField(fl.id, patch); load(); };
  async function add() {
    if (!newLabel.trim()) return;
    await api.adminAddContactField(newLabel.trim(), newType);
    setNewLabel("");
    setNewType("text");
    load();
  }
  const TYPES = { text: "טקסט", tel: "טלפון (נבדק שהמספר תקין)", email: "אימייל (נבדק שהכתובת תקינה)" };
  return (
    <div className="admin-panel">
      <div className="admin-panel-h" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>פרטי קשר בטופס הדיווח</span>
        {onClose && <button className="btn btn-sm" onClick={onClose}>סגור</button>}
      </div>
      <div className="admin-section">
        <p className="muted" style={{ marginTop: 0 }}>השדות שהמשתמש ממלא בסוף הדיווח. גררו לשינוי הסדר.</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
          {shown.map((fl) => (
            <div key={fl.id} data-sort-group="contact-fields" data-sort-id={fl.id} className={"container-row" + (dragId === fl.id ? " dragging" : "")} onPointerDown={(e) => editingId !== fl.id && startDrag(e, fl)}>
              {editingId === fl.id ? (
                <InlineEdit initial={fl.label} width={180} onCancel={() => setEditingId(null)} onSave={async (t) => { if (t) await update(fl, { label: t }); setEditingId(null); }} />
              ) : (
                <span style={{ flex: 1, fontWeight: 600 }}>{fl.label}</span>
              )}
              <select value={fl.field_type} onChange={(e) => update(fl, { field_type: e.target.value })} style={{ width: "auto" }}>
                {Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <label className={"req-toggle" + (fl.required ? " on" : "")}>
                <input type="checkbox" checked={fl.required} onChange={(e) => update(fl, { required: e.target.checked })} />
                חובה
              </label>
              <button className="btn btn-sm btn-soft" onClick={() => setEditingId(fl.id)}>✎ שינוי טקסט</button>
              <button className="btn btn-sm btn-soft" onClick={async () => { if (window.confirm(`למחוק את השדה "${fl.label}" מהטופס?\n(בדיווחים קודמים הוא יישאר)`)) update(fl, { active: false }); }}>מחק</button>
            </div>
          ))}
        </div>
        <label>הוספת שדה</label>
        <div style={{ display: "flex", gap: 6 }}>
          <input type="text" placeholder='למשל: "כתובת"' value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          <select value={newType} onChange={(e) => setNewType(e.target.value)} style={{ width: "auto" }}>
            {Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn btn-sm btn-pr" style={{ whiteSpace: "nowrap" }} onClick={add} disabled={!newLabel.trim()}>+ הוסף</button>
        </div>
      </div>
    </div>
  );
}

// Downloads a full backup of the database as a .sql file, after asking for the backup password
function BackupButton() {
  const [busy, setBusy] = useState(false);
  async function download() {
    const password = window.prompt("סיסמת הגיבוי:");
    if (!password) return;
    setBusy(true);
    try {
      const blob = await api.adminBackup(password);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `backup-${new Date().toISOString().slice(0, 10)}.sql`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      window.alert(e.message === "401" ? "הסיסמה שגויה." : e.message === "503" ? "עדיין לא הוגדרה סיסמת גיבוי בשרת." : "הגיבוי נכשל, הקובץ לא ירד. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button className="btn btn-soft" onClick={download} disabled={busy}>
      {busy ? "מכין גיבוי..." : "הורדת גיבוי מלא (קובץ SQL)"}
    </button>
  );
}

// One fixed text of the report form: edit and save, or go back to the original wording
function UiTextRow({ def, saved, onSaved }) {
  const current = saved || def.default;
  const [text, setText] = useState(current);
  const [status, setStatus] = useState(null);
  useEffect(() => setText(current), [current]);
  const dirty = text.trim() !== current;

  async function save(value) {
    try {
      await api.adminSetUiText(def.key, value === def.default ? "" : value);
      onSaved(def.key, value === def.default ? undefined : value);
      setStatus("✓ נשמר");
      setTimeout(() => setStatus(null), 2000);
    } catch {
      setStatus("השמירה נכשלה");
    }
  }

  return (
    <div>
      <label>{def.where}</label>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <input type="text" value={text} onChange={(e) => { setText(e.target.value); setStatus(null); }} style={{ flex: "1 1 260px" }} />
        {dirty && <button className="btn btn-sm btn-pr" onClick={() => save(text.trim())} disabled={!text.trim()}>שמור</button>}
        {dirty && <button className="btn btn-sm" onClick={() => setText(current)}>ביטול</button>}
        {!dirty && saved && <button className="btn btn-sm btn-soft" onClick={() => save(def.default)}>חזרה לניסוח המקורי</button>}
        {status && <span className="muted">{status}</span>}
      </div>
    </div>
  );
}

function UiTextsPanel({ onClose }) {
  const [saved, setSaved] = useState(null);
  useEffect(() => { api.getUiTexts().then(setSaved); }, []);
  const onSaved = (key, value) => setSaved((p) => ({ ...p, [key]: value }));
  return (
    <div className="admin-panel">
      <div className="admin-panel-h" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>נוסחים קבועים בטופס הדיווח</span>
        {onClose && <button className="btn btn-sm" onClick={onClose}>סגור</button>}
      </div>
      <div className="admin-section">
        <p className="muted" style={{ marginTop: 0 }}>
          הניסוח כאן משותף לכל הפריטים. במקום [פריט] יופיע שם הפריט, ובמקום [איבדת/מצאת] המילה המתאימה.
        </p>
        {saved && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {UI_TEXTS.map((def) => <UiTextRow key={def.key} def={def} saved={saved[def.key]} onSaved={onSaved} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// This item's own "בתוך מה היה?" list: which items a reporter can pick as "it was inside this",
// in what order (drag). Add, remove, or replace it with a copy of another item's list. Every change
// saves the whole list at once.
function ItemContainersEditor({ item, items }) {
  const [list, setList] = useState([]);
  const [addId, setAddId] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [copyQ, setCopyQ] = useState("");
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    setMsg(null);
    api.adminItemContainers(item.id).then(setList);
  }, [item.id]);

  async function save(next) {
    setList(next);
    await api.adminSetItemContainers(item.id, next.map((x) => x.id));
  }

  const { shown, startDrag, dragId } = usePointerSort(list, "item-containers", save);

  async function remove(it) {
    if (!window.confirm(`האם את/ה בטוח/ה שברצונך להסיר את "${it.name}" מהרשימה של "${item.name}"?`)) return;
    save(list.filter((x) => x.id !== it.id));
  }

  function add() {
    const it = items.find((x) => x.id === Number(addId));
    if (!it) return;
    save([...list, { id: it.id, name: it.name }]);
    setAddId("");
  }

  async function copy() {
    const src = items.find((x) => x.id === Number(copyFrom));
    if (!src) return;
    const srcList = (await api.adminItemContainers(src.id)).filter((x) => x.id !== item.id);
    if (!window.confirm(`להחליף את הרשימה של "${item.name}" ברשימה של "${src.name}" (${srcList.length} פריטים)?`)) return;
    await save(srcList);
    setCopyFrom("");
    setMsg(`✓ הועתקה הרשימה של "${src.name}"`);
  }

  const inList = new Set(list.map((x) => x.id));
  const query = copyQ.trim();
  return (
    <div style={{ marginBottom: 18, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
      <label>רשימת "בתוך מה היה?" של {item.name}</label>
      {!item.can_be_contained && (
        <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>שימו לב: השאלה "האם היה בתוך משהו?" כבוייה לפריט הזה (בשאלות מיוחדות).</p>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
        {shown.map((it, i) => (
          <div
            key={it.id}
            data-sort-group="item-containers"
            data-sort-id={it.id}
            onPointerDown={(e) => startDrag(e, it)}
            className={"container-row" + (dragId === it.id ? " dragging" : "")}
          >
            <span className="muted" style={{ width: 22 }}>{i + 1}.</span>
            <span style={{ flex: 1, fontWeight: 600 }}>{it.name}{it.is_hidden && <span className="muted"> (מוסתר)</span>}</span>
            <button type="button" className="btn btn-sm btn-soft" onClick={() => remove(it)}>הסר</button>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <select value={addId} onChange={(e) => setAddId(e.target.value)}>
          <option value="">— הוספת פריט לרשימה —</option>
          {items.filter((x) => x.id !== item.id && !inList.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.sub_name})</option>)}
        </select>
        <button className="btn btn-sm btn-pr" style={{ whiteSpace: "nowrap", flexShrink: 0 }} onClick={add} disabled={!addId}>+ הוסף</button>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <input type="text" placeholder="חיפוש פריט להעתקה..." value={copyQ} onChange={(e) => setCopyQ(e.target.value)} style={{ flex: "1 1 140px" }} />
        <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} style={{ flex: "2 1 200px" }}>
          <option value="">— 📋 העתק רשימה מפריט אחר —</option>
          {items.filter((x) => x.id !== item.id && (!query || x.name.includes(query))).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.sub_name})</option>)}
        </select>
        <button className="btn btn-sm" style={{ whiteSpace: "nowrap", flexShrink: 0 }} onClick={copy} disabled={!copyFrom}>העתק</button>
        {msg && <span style={{ color: "#15803d", fontWeight: 600, fontSize: 13 }}>{msg}</span>}
      </div>
    </div>
  );
}

function OtherAnswersPanel() {
  const [rows, setRows] = useState([]);
  const [reassignValue, setReassignValue] = useState({});

  function load() { api.adminOtherAnswers().then(setRows); }
  useEffect(load, []);

  async function promote(row) {
    await api.adminPromoteOther(row.attribute_id, row.text, true);
    load();
  }

  async function reassign(row) {
    const valueId = reassignValue[row.sample_id];
    if (!valueId) return;
    await api.adminReassignOtherAnswer(row.attribute_id, row.text, valueId);
    load();
  }

  if (!rows.length) return null;

  return (
    <div className="admin-panel">
      <div className="admin-panel-h">💬 תשובות "אחר" שנצברו בשאלות על הפריט ({rows.length})</div>
      <div className="admin-section">
        {rows.map((r) => (
          <div key={r.attribute_id + "|" + r.text} style={{ borderBottom: "1px solid var(--border)", paddingBottom: 10, marginBottom: 10 }}>
            <div>{r.item_name && <span className="muted">{r.item_name} / </span>}<b>{r.attribute_name}</b> — "{r.text}"</div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>הופיע {r.count} פעמים</div>
            <div className="row" style={{ alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 0 }}>
              <button className="btn btn-sm btn-pr" onClick={() => promote(r)}>+ הוסף לרשימה</button>
              {!!r.values?.length && (
                <>
                  <select
                    style={{ width: "auto" }}
                    value={reassignValue[r.sample_id] || ""}
                    onChange={(e) => setReassignValue((p) => ({ ...p, [r.sample_id]: Number(e.target.value) || null }))}
                  >
                    <option value="">— שייך לערך קיים —</option>
                    {r.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
                  </select>
                  <button className="btn btn-sm" onClick={() => reassign(r)} disabled={!reassignValue[r.sample_id]}>שייך</button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// One report where the reporter couldn't find their item and typed free text instead
// (items.is_other_placeholder). The admin either reassigns it to an existing item, or approves
// it by creating a new item (in a category they pick) and reassigning the report to that.
function OtherItemRow({ row, categories, onDone, onCatalogChanged }) {
  const [mode, setMode] = useState(null); // null | "existing" | "new"
  const [mainId, setMainId] = useState(null);
  const [subId, setSubId] = useState(null);
  const [items, setItems] = useState([]);
  const [itemId, setItemId] = useState(null);
  const [name, setName] = useState(row.other_item_text);

  const main = categories.find((m) => m.id === mainId);
  const subs = main?.subs || [];

  useEffect(() => {
    if (mode === "existing" && subId) api.getItems(subId).then(setItems);
    else setItems([]);
  }, [mode, subId]);

  async function reassign() {
    if (!itemId) return;
    await api.adminReassignOtherItem(row.report_id, itemId);
    onDone();
  }

  async function approve() {
    if (!subId || !name.trim()) return;
    await api.adminApproveOtherItem(row.report_id, subId, name.trim());
    onDone();
    onCatalogChanged(); // a brand-new item was just created — refresh the items sidebar so it shows up
  }

  return (
    <div className="row" style={{ alignItems: "flex-start", borderBottom: "1px solid var(--border)", paddingBottom: 10, marginBottom: 10 }}>
      <div className="col">
        <div><b>#{row.report_id}</b> ({row.type === "lost" ? "אבידה" : "מציאה"}) — "{row.other_item_text}"</div>
        <div className="opts" style={{ marginTop: 6 }}>
          <button type="button" className={"opt-btn" + (mode === "existing" ? " sel" : "")} onClick={() => setMode("existing")}>שינוי לפריט קיים</button>
          <button type="button" className={"opt-btn" + (mode === "new" ? " sel" : "")} onClick={() => setMode("new")}>אישור כפריט חדש</button>
        </div>

        {mode === "existing" && (
          <div className="row" style={{ marginTop: 8, alignItems: "flex-end" }}>
            <div className="col">
              <select value={mainId || ""} onChange={(e) => { setMainId(Number(e.target.value) || null); setSubId(null); setItemId(null); }}>
                <option value="">— קטגוריה —</option>
                {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
            <div className="col">
              <select value={subId || ""} onChange={(e) => { setSubId(Number(e.target.value) || null); setItemId(null); }} disabled={!mainId}>
                <option value="">— תת-קטגוריה —</option>
                {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="col">
              <select value={itemId || ""} onChange={(e) => setItemId(Number(e.target.value) || null)} disabled={!subId}>
                <option value="">— פריט —</option>
                {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
              </select>
            </div>
            <div className="col" style={{ flex: "0 0 90px" }}>
              <button className="btn btn-sm btn-pr" onClick={reassign} disabled={!itemId}>עדכן</button>
            </div>
          </div>
        )}

        {mode === "new" && (
          <div className="row" style={{ marginTop: 8, alignItems: "flex-end" }}>
            <div className="col">
              <select value={mainId || ""} onChange={(e) => { setMainId(Number(e.target.value) || null); setSubId(null); }}>
                <option value="">— קטגוריה —</option>
                {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
            <div className="col">
              <select value={subId || ""} onChange={(e) => setSubId(Number(e.target.value) || null)} disabled={!mainId}>
                <option value="">— תת-קטגוריה —</option>
                {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="col">
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="שם הפריט..." />
            </div>
            <div className="col" style={{ flex: "0 0 110px" }}>
              <button className="btn btn-sm btn-pr" onClick={approve} disabled={!subId || !name.trim()}>אשר והוסף</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Review queue for reports whose reporter picked "אחר" (couldn't find their item) and typed free
// text describing it — mirrors OtherAnswersPanel but at the item level, not the attribute level.
function OtherItemsPanel({ onCatalogChanged }) {
  const [rows, setRows] = useState([]);
  const [categories, setCategories] = useState([]);

  function load() { api.adminOtherItems().then(setRows); }
  useEffect(() => {
    load();
    api.adminCategories().then(setCategories);
  }, []);

  if (!rows.length) return null;

  return (
    <div className="admin-panel">
      <div className="admin-panel-h">📥 דיווחים עם פריט "אחר" הממתינים לסקירה ({rows.length})</div>
      <div className="admin-section">
        {rows.map((r) => (
          <OtherItemRow key={r.report_id} row={r} categories={categories} onDone={load} onCatalogChanged={onCatalogChanged} />
        ))}
      </div>
    </div>
  );
}

function CategoryEditor({ item, categories, onMoved }) {
  const [subId, setSubId] = useState(item.sub_id);
  const [newSubName, setNewSubName] = useState("");
  const [newSubMain, setNewSubMain] = useState(item.main_id);

  useEffect(() => setSubId(item.sub_id), [item.sub_id]);

  async function move() {
    if (subId === item.sub_id) return;
    await api.adminMoveItemCategory(item.id, subId);
    onMoved();
  }

  async function addSub() {
    if (!newSubName) return;
    await api.adminAddSubcategory(newSubMain, newSubName);
    setNewSubName("");
    onMoved(true);
  }

  const [delSub, setDelSub] = useState("");
  const [moveTo, setMoveTo] = useState("");
  const [needsMove, setNeedsMove] = useState(null); // item count when the chosen sub-category isn't empty
  const subName = (id) => categories.flatMap((m) => m.subs.map((s) => ({ ...s, main: m.name }))).find((s) => s.id === Number(id));

  async function deleteSub() {
    if (!delSub) return;
    const s = subName(delSub);
    if (needsMove && !moveTo) return;
    const msg = needsMove
      ? `להעביר ${needsMove} פריטים ל"${subName(moveTo)?.name}" ולמחוק את תת-הקטגוריה "${s.name}"?`
      : `האם את/ה בטוח/ה שברצונך למחוק את תת-הקטגוריה "${s.name}"?`;
    if (!window.confirm(msg)) return;
    try {
      await api.adminDeleteSubcategory(Number(delSub), needsMove ? Number(moveTo) : undefined);
    } catch (e) {
      const m = /"count":(\d+)/.exec(e.message);
      if (m) return setNeedsMove(Number(m[1]));
      return window.alert("המחיקה נכשלה, נסו שוב.");
    }
    setDelSub("");
    setMoveTo("");
    setNeedsMove(null);
    onMoved(true);
  }

  return (
    <div style={{ marginBottom: 18, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
      <label>שיוך קטגוריה</label>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="col">
          <select value={subId} onChange={(e) => setSubId(Number(e.target.value))}>
            {categories.map((m) => (
              <optgroup label={m.name} key={m.id}>
                {m.subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="col" style={{ flex: "0 0 120px" }}>
          <button className="btn btn-sm" onClick={move} disabled={subId === item.sub_id}>שנה שיוך</button>
        </div>
      </div>
      <label style={{ marginTop: 8 }}>הוספת תת-קטגוריה חדשה</label>
      <div className="row" style={{ alignItems: "flex-end", marginBottom: 0 }}>
        <div className="col" style={{ flex: "0 0 160px" }}>
          <select value={newSubMain} onChange={(e) => setNewSubMain(Number(e.target.value))}>
            {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div className="col">
          <input type="text" placeholder="שם תת-קטגוריה..." value={newSubName} onChange={(e) => setNewSubName(e.target.value)} />
        </div>
        <div className="col" style={{ flex: "0 0 100px" }}>
          <button className="btn btn-sm btn-pr" onClick={addSub}>+ הוסף</button>
        </div>
      </div>
      <label style={{ marginTop: 8 }}>מחיקת תת-קטגוריה</label>
      <div className="row" style={{ alignItems: "flex-end", marginBottom: 0 }}>
        <div className="col">
          <select value={delSub} onChange={(e) => { setDelSub(e.target.value); setNeedsMove(null); setMoveTo(""); }}>
            <option value="">— בחר/י תת-קטגוריה למחיקה —</option>
            {categories.map((m) => (
              <optgroup label={m.name} key={m.id}>
                {m.subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        {needsMove && (
          <div className="col">
            <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">— יש בה {needsMove} פריטים. להעביר אותם ל: —</option>
              {categories.map((m) => (
                <optgroup label={m.name} key={m.id}>
                  {m.subs.filter((s) => s.id !== Number(delSub)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
        )}
        <div className="col" style={{ flex: "0 0 auto" }}>
          <button className="btn btn-sm btn-soft" onClick={deleteSub} disabled={!delSub || (needsMove && !moveTo)}>
            {needsMove ? "העבר ומחק" : "מחק"}
          </button>
        </div>
      </div>
    </div>
  );
}

// One sortable list: drag by the handle, or the arrows. inside(row) returns what a row opens to
// (null = nothing to open).
function OrderList({ rows, group, onReorder, inside = () => null }) {
  const { shown, startDrag, dragId } = usePointerSort(rows, group, onReorder);
  const [openId, setOpenId] = useState(null);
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
          {content ? (
            <button type="button" className="adm-order-name" aria-expanded={open} onClick={() => setOpenId(open ? null : r.id)}>
              <span className={"adm-chev" + (open ? " open" : "")}>‹</span>
              <span>{r.name}</span>
            </button>
          ) : <span className="adm-order-name">{r.name}</span>}
          <button type="button" className="adm-order-btn" aria-label={`להעלות את ${r.name}`} title="להעלות" disabled={i === 0} onClick={() => step(i, -1)}>↑</button>
          <button type="button" className="adm-order-btn" aria-label={`להוריד את ${r.name}`} title="להוריד" disabled={i === shown.length - 1} onClick={() => step(i, 1)}>↓</button>
        </div>
        {open && <div className="adm-order-in">{content}</div>}
      </div>
    );
  });
}

// The admin's own order: categories, the sub-categories in each, and the items in those. A level with
// just one row is skipped. Saved on every move.
function CategoryOrderPanel({ categories, setCategories, items, setItems, reload }) {
  const saving = useRef(Promise.resolve()); // one save at a time, so quick moves are stored in the order they were made

  function save(send) {
    saving.current = saving.current.then(send).catch(async () => {
      window.alert("שמירת הסדר נכשלה, נסו שוב.");
      await reload().catch(() => {});
    });
  }
  function saveMains(next) {
    setCategories(next);
    save(() => api.adminReorderCategories(next.map((m) => m.id)));
  }
  function saveSubs(main, subs) {
    setCategories(categories.map((m) => (m.id === main.id ? { ...m, subs } : m)));
    save(() => api.adminReorderSubcategories(subs.map((s) => s.id)));
  }
  function saveItems(sub, next) {
    const queue = [...next];
    setItems((prev) => prev.map((it) => (it.sub_id === sub.id && !it.is_hidden ? queue.shift() : it)));
    save(() => api.adminReorderItems(next.map((it) => it.id)));
  }

  const itemsOf = (s) => {
    const rows = items.filter((it) => it.sub_id === s.id && !it.is_hidden);
    return rows.length > 1 ? <OrderList rows={rows} group={"order-items-" + s.id} onReorder={(next) => saveItems(s, next)} /> : null;
  };
  const insideMain = (m) =>
    m.subs.length > 1 ? <OrderList rows={m.subs} group={"order-subs-" + m.id} onReorder={(subs) => saveSubs(m, subs)} inside={itemsOf} />
      : m.subs.length ? itemsOf(m.subs[0]) : null;

  return (
    <div className="adm-tree">
      <p className="muted" style={{ margin: "0 0 6px" }}>גררו את ⠿ או לחצו על החיצים. לחיצה על שם פותחת את מה שבתוכו. הסדר נשמר מיד, וכך יופיע גם בטופס הדיווח.</p>
      <OrderList rows={categories} group="order-mains" onReorder={saveMains} inside={insideMain} />
    </div>
  );
}

// Copy questions from another item onto this one — everything comes along (answers and their
// order, follow-ups, type, max picks, required, "אחר", weight). Pick the item, untick what isn't wanted.
function CopyQuestionsPanel({ item, items, onDone }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [fromId, setFromId] = useState(null);
  const [srcQs, setSrcQs] = useState([]);
  const [picked, setPicked] = useState(new Set());
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!fromId) return setSrcQs([]);
    api.adminGetItemAttributes(fromId).then((qs) => {
      setSrcQs(qs);
      setPicked(new Set(qs.map((x) => x.id)));
    });
  }, [fromId]);

  async function copy() {
    if (!fromId || !picked.size) return;
    const r = await api.adminCopyQuestions(item.id, fromId, [...picked]);
    setMsg(`✓ הועתקו ${r.count} שאלות`);
    setFromId(null);
    onDone();
  }

  if (!open) {
    return <button className="admin-add-btn" style={{ marginBottom: 10 }} onClick={() => { setOpen(true); setMsg(null); }}>📋 העתק שאלות מפריט אחר</button>;
  }
  const query = q.trim();
  const options = items.filter((it) => it.id !== item.id && (!query || it.name.includes(query)));
  return (
    <div className="q-card" style={{ marginBottom: 10 }}>
      <div className="q-card-body">
        <label>מאיזה פריט להעתיק שאלות? (כל שאלה מועתקת עם הכול: תשובות, סדר, פירוטים, חובה, "אחר")</label>
        <input type="text" placeholder="חיפוש פריט..." value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />
        <select value={fromId || ""} onChange={(e) => setFromId(Number(e.target.value) || null)}>
          <option value="">— בחר/י פריט ({options.length}) —</option>
          {options.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.sub_name})</option>)}
        </select>
        {fromId && !srcQs.length && <p className="muted">לפריט הזה אין שאלות.</p>}
        {srcQs.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, margin: "10px 0" }}>
            {srcQs.map((x) => (
              <label key={x.id} style={{ display: "flex", gap: 6, alignItems: "center", margin: 0, fontSize: 14, color: "var(--text)" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto", margin: 0 }}
                  checked={picked.has(x.id)}
                  onChange={(e) => setPicked((p) => { const n = new Set(p); e.target.checked ? n.add(x.id) : n.delete(x.id); return n; })}
                />
                <b>{x.name}</b>
                <span className="muted">({x.values.length ? x.values.map((v) => v.value).slice(0, 5).join(", ") + (x.values.length > 5 ? "…" : "") : INPUT_TYPE_LABEL[x.input_type]})</span>
              </label>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
          <button className="btn btn-sm btn-pr" onClick={copy} disabled={!fromId || !picked.size}>העתק {picked.size && fromId ? `(${picked.size})` : ""}</button>
          <button className="btn btn-sm" onClick={() => setOpen(false)}>סגור</button>
          {msg && <span style={{ color: "#15803d", fontWeight: 600, fontSize: 13 }}>{msg}</span>}
        </div>
      </div>
    </div>
  );
}

// the wording of a multi-unit item's "how many?" question — no default, so the admin writes it
function UnitsPromptField({ initial, onSave, label = 'השאלה שהמשתמש יראה (למשל: "כמה טבעות נמצאו יחד?")', placeholder = "כתבו את ניסוח השאלה...", needed = true }) {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(false);
  const dirty = text.trim() !== initial;
  async function save() {
    await onSave(text.trim());
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }
  return (
    <div style={{ marginTop: 10 }}>
      <label>{label}</label>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          type="text"
          className={needed && !initial && !text.trim() ? "input-err" : undefined}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && dirty) save(); }}
        />
        {dirty && <button className="btn btn-sm btn-pr" style={{ flexShrink: 0 }} onClick={save}>שמור</button>}
        {saved && <span className="muted" style={{ flexShrink: 0 }}>✓ נשמר</span>}
      </div>
      {needed && !initial && <p className="err-text" style={{ margin: "4px 0 0", fontSize: 12 }}>כל עוד אין ניסוח, השאלה לא תוצג למשתמש.</p>}
    </div>
  );
}

// the "how many?" answers besides the numbers (e.g. "יותר מ-5", "לא ידוע"): add, reword, remove.
// Every change saves the whole list.
function UnitsExtrasEditor({ list, onSave }) {
  const [newText, setNewText] = useState("");
  const [editing, setEditing] = useState(null);
  async function add() {
    const t = newText.trim();
    if (!t || list.includes(t)) return setNewText("");
    await onSave([...list, t]);
    setNewText("");
  }
  return (
    <div style={{ marginTop: 10 }}>
      <label>תשובות נוספות מלבד המספרים (למשל: "יותר מ-5", "לא ידוע"). מי שבוחר בהן ממלא תיאור אחד.</label>
      <div className="chip-row">
        {list.map((t) =>
          editing === t ? (
            <InlineEdit key={t} initial={t} onCancel={() => setEditing(null)} onSave={async (v) => { if (v && v !== t && !list.includes(v)) await onSave(list.map((x) => (x === t ? v : x))); setEditing(null); }} />
          ) : (
            <span className="tag" key={t}>
              {t}
              <button type="button" className="tag-x" title="שינוי הנוסח" onClick={() => setEditing(t)}>✎</button>
              <button type="button" className="tag-x" title="הסר" onClick={() => onSave(list.filter((x) => x !== t))}>✕</button>
            </span>
          )
        )}
        {!list.length && <span className="muted">אין תשובות נוספות</span>}
      </div>
      <div className="chip-add-row">
        <input type="text" placeholder="תשובה חדשה..." value={newText} onChange={(e) => setNewText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <button className="btn btn-sm btn-pr" onClick={add} disabled={!newText.trim()}>+ הוסף</button>
      </div>
    </div>
  );
}

// an answer's description field: when ticked, picking this answer opens a field whose label the
// admin writes (e.g. "נא לתאר את התליון"). Optionally letter boxes (up to 5) or a name instead.
// "show this question only if…": a list of conditions, each "in question X one of these answers
// was picked" (or none of them was), combined with "all" or "any". candidates: the questions a
// condition may point at (other base questions, or the same item's other questions). compact: the
// item cards show just a summary line until opened.
const emptyConditions = { mode: "all", rules: [] };
const cleanDraft = (d) => (d.rules.length ? d : null);

function ConditionsEditor({ attr, candidates, onSave, compact }) {
  const qs = candidates.filter((a) => a.id !== attr.id && (a.input_type === "single" || a.input_type === "multi") && a.values?.length);
  const saved = attr.conditions || null;
  const [draft, setDraft] = useState(saved || emptyConditions);
  const [open, setOpen] = useState(!compact);
  const [status, setStatus] = useState(null);
  const savedKey = JSON.stringify(saved);
  useEffect(() => setDraft(saved || emptyConditions), [savedKey]);
  const dirty = JSON.stringify(cleanDraft(draft)) !== savedKey;
  const incomplete = draft.rules.some((r) => !r.value_ids.length);
  const setRule = (i, patch) => setDraft((d) => ({ ...d, rules: d.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  async function save() {
    try {
      await onSave(cleanDraft(draft));
      setStatus("✓ נשמר");
      setTimeout(() => setStatus(null), 2000);
    } catch {
      setStatus("השמירה נכשלה");
    }
  }

  return (
    <div className={"condition-box" + (compact ? " compact" : "")}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b>הצגה בתנאי:</b>
        <span className={saved ? undefined : "muted"}>{saved ? "תוצג רק אם " + describeConditions(saved, candidates) : "השאלה מוצגת תמיד"}</span>
        {compact && <button className="btn btn-sm" onClick={() => setOpen(!open)}>{open ? "סגור" : saved ? "עריכת התנאים" : "+ הוספת תנאי"}</button>}
        {status && <span className="muted">{status}</span>}
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          {!qs.length && <p className="muted" style={{ margin: 0, fontSize: 12 }}>(צריך קודם עוד שאלה עם רשימת תשובות{compact ? " בפריט הזה" : " מבין שאלות הבסיס"})</p>}
          {draft.rules.length > 1 && (
            <div className="cond-mode">
              להציג אם מתקיימים:
              <label><input type="radio" checked={draft.mode !== "any"} onChange={() => setDraft({ ...draft, mode: "all" })} /> כל התנאים</label>
              <label><input type="radio" checked={draft.mode === "any"} onChange={() => setDraft({ ...draft, mode: "any" })} /> לפחות אחד מהתנאים</label>
            </div>
          )}
          {draft.rules.map((r, i) => {
            const q = qs.find((x) => x.id === r.attribute_id);
            return (
              <div className="cond-rule" key={i}>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span>{i === 0 ? "אם" : draft.mode === "any" ? "או אם" : "וגם אם"} בשאלה</span>
                  <select value={r.attribute_id} onChange={(e) => setRule(i, { attribute_id: Number(e.target.value), value_ids: [] })} style={{ width: "auto" }}>
                    {!q && <option value={r.attribute_id}>שאלה שנמחקה</option>}
                    {qs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <select value={r.negate ? "1" : ""} onChange={(e) => setRule(i, { negate: !!e.target.value })} style={{ width: "auto" }}>
                    <option value="">נבחרה אחת מהתשובות</option>
                    <option value="1">לא נבחרה אף אחת מהתשובות</option>
                  </select>
                  <button className="btn btn-sm btn-soft" onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, j) => j !== i) })}>✕ הסר תנאי</button>
                </div>
                <div className="cond-values">
                  {(q?.values || []).map((v) => (
                    <label key={v.id} className={"req-toggle" + (r.value_ids.includes(v.id) ? " on" : "")}>
                      <input type="checkbox" checked={r.value_ids.includes(v.id)} onChange={(e) => setRule(i, { value_ids: e.target.checked ? [...r.value_ids, v.id] : r.value_ids.filter((x) => x !== v.id) })} />
                      {v.value}
                    </label>
                  ))}
                </div>
                {!r.value_ids.length && <p className="err-text" style={{ margin: "4px 0 0", fontSize: 12 }}>יש לסמן לפחות תשובה אחת</p>}
              </div>
            );
          })}
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
            <button className="btn btn-sm" disabled={!qs.length} onClick={() => setDraft({ ...draft, rules: [...draft.rules, { attribute_id: qs[0].id, value_ids: [], negate: false }] })}>+ הוסף תנאי</button>
            {dirty && <button className="btn btn-sm btn-pr" onClick={save} disabled={incomplete}>שמור תנאים</button>}
            {dirty && <button className="btn btn-sm" onClick={() => setDraft(saved || emptyConditions)}>ביטול</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function DetailSettings({ v, onSave, onClose }) {
  const [on, setOn] = useState(!!v.detail_kind);
  const [prompt, setPrompt] = useState(v.detail_prompt || "");
  const [letters, setLetters] = useState(v.detail_kind === "letters_or_text");
  const [required, setRequired] = useState(v.detail_required !== false);
  const missing = on && !prompt.trim();
  return (
    <div className="detail-settings">
      <div style={{ fontWeight: 700, marginBottom: 8 }}>שדה תיאור לתשובה "{v.value}"</div>
      <label className="detail-check">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        כשהמשתמש בוחר בתשובה הזו — לפתוח לו שדה טקסט לתיאור
      </label>
      {on && (
        <>
          <label style={{ marginTop: 8 }}>הטקסט שהמשתמש יראה מעל השדה</label>
          <input
            type="text"
            className={missing ? "input-err" : undefined}
            placeholder='למשל: "נא לתאר את התליון"'
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <label className="detail-check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={letters} onChange={(e) => setLetters(e.target.checked)} />
            במקום שדה טקסט: לשאול "אותיות או שם?" (תיבה לכל אות, עד 5)
          </label>
          <label className="detail-check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            חובה למלא (המשתמש לא יוכל להמשיך בלי למלא)
          </label>
        </>
      )}
      <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
        <button className="btn btn-sm btn-pr" disabled={missing} onClick={() => onSave(on ? (letters ? "letters_or_text" : "text") : null, prompt.trim(), required)}>שמור</button>
        <button className="btn btn-sm" onClick={onClose}>ביטול</button>
        {missing && <span className="err-text" style={{ fontSize: 12, alignSelf: "center" }}>יש לכתוב את הטקסט שהמשתמש יראה</span>}
      </div>
    </div>
  );
}

// answers typed by the admin: separated by commas or new lines, blanks dropped. A value wrapped in
// quotes ("..." / ״...״ / “...”) stays one value even if it has commas in it. A quote inside a word
// (צה"ל) is just part of the word.
const QUOTES = ['"', "״", "“", "”"];
function parseValuesInput(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[ \t]/.test(text[i])) i++;
    let value = "";
    if (QUOTES.includes(text[i])) {
      // quoted: up to the last quote that is followed only by spaces and then a separator or the end
      let j = i + 1, close = -1;
      for (; j < text.length; j++) {
        if (QUOTES.includes(text[j]) && /^[ \t]*(?:[,\n]|$)/.test(text.slice(j + 1))) { close = j; break; }
      }
      if (close > 0) {
        value = text.slice(i + 1, close);
        i = close + 1;
        while (i < text.length && !/[,\n]/.test(text[i])) i++;
      }
    }
    if (!value) {
      const end = text.slice(i).search(/[,\n]/);
      value = end < 0 ? text.slice(i) : text.slice(i, i + end);
      i = end < 0 ? text.length : i + end;
    }
    i++; // past the separator
    if (value.trim()) out.push(value.trim());
  }
  return out;
}

const isChoiceType = (t) => t === "single" || t === "multi";

// "מעיל / צבע" or "שאלת בסיס / אזור ארץ"
function listLabel(a) {
  return (a.scope === "universal" ? "שאלת בסיס" : a.item_names[0] || "—") + " / " + a.name;
}

// searchable dropdown over every question in the system (one per item, plus base questions)
function ListPicker({ lists, value, onChange, excludeId, choiceOnly }) {
  const [q, setQ] = useState("");
  const query = q.trim();
  const options = lists
    .filter((a) => a.id !== excludeId && (!choiceOnly || isChoiceType(a.input_type)))
    .map((a) => ({ id: a.id, label: listLabel(a) }))
    .filter((o) => !query || o.label.includes(query))
    .sort((x, y) => x.label.localeCompare(y.label, "he"));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <input type="text" placeholder="חיפוש לפי שם פריט או שאלה..." value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={value || ""} onChange={(e) => onChange(Number(e.target.value) || null)}>
        <option value="">— בחר/י ({options.length}) —</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </div>
  );
}

// "+ add a question" form. For items it can either copy an existing question (the item gets its
// own independent copy, answers included) or create a brand-new one.
// onSubmit gets { existingId } or { payload: {name, input_type, values} }. alwaysOpen/submitLabel/
// disabled are for the bulk "add to several items" panel.
function NewAttributeForm({ onSubmit, allowExisting, alwaysOpen, submitLabel = "+ הוסף שאלה", disabled }) {
  const [open, setOpen] = useState(!!alwaysOpen);
  const [mode, setMode] = useState(allowExisting ? "existing" : "new");
  const [existing, setExisting] = useState([]);
  const [existingId, setExistingId] = useState(null);
  const [name, setName] = useState("");
  const [inputType, setInputType] = useState("single");
  const [maxSelect, setMaxSelect] = useState(2);
  const [valuesText, setValuesText] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && allowExisting) api.adminListAttributes().then(setExisting);
  }, [open, allowExisting]);

  const ready = mode === "existing" ? !!existingId : !!name.trim();

  async function submit() {
    if (!ready || disabled) return;
    setBusy(true);
    try {
      if (mode === "existing") {
        await onSubmit({ existingId });
      } else {
        const values = inputType === "single" || inputType === "multi" ? parseValuesInput(valuesText) : [];
        await onSubmit({ payload: { name: name.trim(), input_type: inputType, max_select: maxSelect, values: values.filter((v) => !startsWithOther(v)) } });
      }
      setName("");
      setValuesText("");
      setExistingId(null);
      if (!alwaysOpen) setOpen(false);
      else if (allowExisting) api.adminListAttributes().then(setExisting);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <button className="admin-add-btn" onClick={() => setOpen(true)}>+ הוסף שאלה</button>;
  }

  return (
    <div className="q-card">
      <div className="q-card-body">
        {allowExisting && (
          <div className="opts" style={{ marginBottom: 10 }}>
            <button type="button" className={"opt-btn" + (mode === "existing" ? " sel" : "")} onClick={() => setMode("existing")}>
              העתק שאלה קיימת
            </button>
            <button type="button" className={"opt-btn" + (mode === "new" ? " sel" : "")} onClick={() => setMode("new")}>
              שאלה חדשה
            </button>
          </div>
        )}
        {mode === "existing" && (
          <div style={{ marginBottom: 10 }}>
            <label>בחר/י שאלה להעתקה</label>
            <ListPicker lists={existing.filter((a) => a.scope === "item")} value={existingId} onChange={setExistingId} />
            <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              תיווצר העתקה של השאלה עם כל התשובות שלה. שינויים בה לא ישפיעו על פריטים אחרים.
            </p>
          </div>
        )}
        {mode === "new" && <>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="col">
            <label>שם השאלה</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="לדוגמה: חברה" autoFocus />
          </div>
          <div className="col" style={{ flex: "0 0 auto" }}>
            <label>סוג</label>
            <TypePicker type={inputType} max={maxSelect} onChange={(t, m) => { setInputType(t); setMaxSelect(m); }} />
          </div>
        </div>
        {(inputType === "single" || inputType === "multi") && (
          <div style={{ marginBottom: 10 }}>
            <label>רשימת ערכים (אחד בכל שורה, או מופרדים בפסיק; ערך שיש בו פסיק — בתוך גרשיים "..."). את "אחר" לא צריך להוסיף, הוא נקבע בתיבה "אפשר אחר".</label>
            <textarea value={valuesText} onChange={(e) => setValuesText(e.target.value)} placeholder={"אדום\nכחול\nירוק"} />
          </div>
        )}
        </>}
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-sm btn-pr" onClick={submit} disabled={!ready || disabled || busy}>
            {busy ? "מוסיף..." : submitLabel}
          </button>
          {!alwaysOpen && <button className="btn btn-sm" onClick={() => setOpen(false)}>ביטול</button>}
        </div>
      </div>
    </div>
  );
}

// One question's full editor card: rename, required toggle, weight, and — for choice-type
// questions — its answer options. Shared by item-specific and universal (base) questions, so
// both get exactly the same editing power.
function QuestionCard({ attr, topExtra, onReload, onRename, onSetType, onSetWeight, onSetRequired, onSetAllowOther, onAddValue, onDeleteValue, onDeleteValues, onSetValueDetail, onRenameValue, onReorderValues, onCopyValues, onDelete, sortProps, dragHandle, dragging, onFollowupsChanged, collapsible = false }) {
  const [open, setOpen] = useState(!collapsible); // collapsible: starts as a one-line row (demo layout)
  const [followupValueId, setFollowupValueId] = useState(null);
  const [editingValueId, setEditingValueId] = useState(null);
  const [detailValueId, setDetailValueId] = useState(null);
  const [selectMode, setSelectMode] = useState(false);
  const [marked, setMarked] = useState(new Set());

  function toggleMark(id) {
    setMarked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  async function deleteMarked() {
    const vals = attr.values.filter((v) => marked.has(v.id));
    if (!vals.length) return;
    if (await onDeleteValues(vals)) {
      setMarked(new Set());
      setSelectMode(false);
    }
  }
  const [name, setName] = useState(attr.name);
  const [newValue, setNewValue] = useState("");
  const [nameStatus, setNameStatus] = useState(null); // null | "saving" | "saved" | error text

  useEffect(() => setName(attr.name), [attr.name]);

  const nameDirty = name.trim() !== attr.name;

  async function saveName() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === attr.name) return setName(attr.name);
    setNameStatus("saving");
    try {
      await onRename(trimmed);
      setNameStatus("saved");
      setTimeout(() => setNameStatus((s) => (s === "saved" ? null : s)), 2000);
    } catch (e) {
      setNameStatus(e.message || "השמירה נכשלה");
    }
  }

  function cancelName() {
    setName(attr.name);
    setNameStatus(null);
  }

  // "אגד, דן, קווים" adds three answers at once
  async function addValue() {
    const parts = parseValuesInput(newValue);
    if (!parts.length) return;
    if (parts.some(startsWithOther)) return window.alert(OTHER_VALUE_MSG);
    for (const p of parts) await onAddValue(p);
    setNewValue("");
  }

  const isChoice = attr.input_type === "single" || attr.input_type === "multi";
  const isCity = attr.is_city; // free text, but its values are extra autocomplete cities
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyLists, setCopyLists] = useState([]);
  const [copyFrom, setCopyFrom] = useState(null);
  const [copyMsg, setCopyMsg] = useState(null);

  function openCopy() {
    setCopyOpen(true);
    setCopyMsg(null);
    api.adminListAttributes().then(setCopyLists);
  }

  async function copyValues() {
    if (!copyFrom) return;
    const n = await onCopyValues(copyFrom);
    setCopyMsg(n ? `✓ נוספו ${n} תשובות` : "כל התשובות כבר קיימות ברשימה");
    setCopyFrom(null);
  }

  // drag answer tags to reorder them (saved on release)
  const { shown: shownValues, startDrag, dragId } = usePointerSort(attr.values, "values-" + attr.id, onReorderValues, () => !selectMode);
  const detailValue = attr.values.find((v) => v.id === detailValueId);
  // when sorting א-ב only pinned answers can be dragged (their order among themselves)
  const canDrag = (v) => !attr.sort_alpha || !!v.pin;

  async function saveValueText(v, text) {
    if (!text || text === v.value) return setEditingValueId(null);
    if (startsWithOther(text)) return window.alert(OTHER_VALUE_MSG);
    try {
      await onRenameValue(v, text);
      setEditingValueId(null);
    } catch (e) {
      window.alert(/כבר קיימת/.test(e.message) ? "תשובה בשם הזה כבר קיימת ברשימה." : "השמירה נכשלה, נסו שוב.");
    }
  }

  if (!open) {
    const typeLabel = INPUT_TYPE_LABEL[attr.is_city ? "city" : attr.input_type] || attr.input_type;
    const n = attr.values?.length || 0;
    return (
      <div className={"q-row" + (dragging ? " dragging" : "")} {...sortProps}>
        {dragHandle}
        <button type="button" className="q-row-toggle" onClick={() => setOpen(true)}>
          <span className="q-row-title">{attr.name}</span>
          <span className="q-row-sum">{typeLabel}{isChoice ? ` · ${n} תשובות` : ""}</span>
          {!!attr.required && <span className="badge badge-wa">חובה</span>}
          {!!attr.conditions && <span className="badge badge-gray">בתנאי</span>}
          <span className="adm-chev">‹</span>
        </button>
        <button type="button" className="q-row-del" title="מחיקת השאלה" aria-label="מחיקת השאלה" onClick={onDelete}>🗑</button>
      </div>
    );
  }

  return (
    <div className={"q-card" + (dragging ? " dragging" : "")} {...sortProps}>
      {collapsible && (
        <button type="button" className="q-card-close" onClick={() => setOpen(false)}>
          <span>{attr.name}</span><span className="adm-chev open">‹</span>
        </button>
      )}
      <div className="q-card-top">
        <div className="q-card-name-wrap">
          {dragHandle}
          <input
            className="q-card-name"
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setNameStatus(null); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName();
              if (e.key === "Escape") cancelName();
            }}
            title="לחיצה לעריכת שם השאלה"
          />
          {nameDirty && (
            <>
              <button className="btn btn-sm btn-pr" onClick={saveName} disabled={!name.trim() || nameStatus === "saving"}>
                {nameStatus === "saving" ? "שומר..." : "שמור"}
              </button>
              <button className="btn btn-sm" onClick={cancelName}>ביטול</button>
            </>
          )}
          {nameStatus === "saved" && <span className="muted">✓ נשמר</span>}
          {nameStatus && nameStatus !== "saving" && nameStatus !== "saved" && (
            <span className="muted" style={{ color: "var(--da)" }}>השמירה נכשלה</span>
          )}
          <TypePicker type={attr.is_city ? "city" : attr.input_type} max={attr.max_select} onChange={onSetType} />
        </div>
        <div className="q-card-actions">
          <label className={"req-toggle" + (attr.required ? " on" : "")}>
            <input type="checkbox" checked={!!attr.required} onChange={(e) => onSetRequired(e.target.checked)} />
            חובה
          </label>
          {isChoice && !isYesNoList(attr.values) && (
            <label className={"req-toggle" + (attr.allow_other !== false ? " on" : "")} title='האם להציג למשתמש את האפשרות "אחר" עם מילוי חופשי'>
              <input type="checkbox" checked={attr.allow_other !== false} onChange={(e) => onSetAllowOther(e.target.checked)} />
              אפשר "אחר"
            </label>
          )}
          <input
            className="score-pill"
            type="number"
            title="משקל בניקוד התאמה"
            value={attr.weight}
            onChange={(e) => onSetWeight(Number(e.target.value))}
          />
          <button className="btn btn-sm btn-soft" onClick={onDelete}>מחק שאלה</button>
        </div>
      </div>
      {topExtra}
      {isCity && (
        <p className="muted" style={{ margin: "10px 14px 0", fontSize: 13 }}>
          המשתמש בוחר עד 3 ערים, עם השלמה אוטומטית מרשימת כל היישובים בישראל. כאן אפשר להוסיף ערים/מקומות נוספים לרשימה:
        </p>
      )}
      {(isChoice || isCity) && (
        <div className="q-card-body">
          {isChoice && !isYesNoList(attr.values) && onReload && (
            <div className="sort-row">
              <label className={"req-toggle" + (attr.sort_alpha ? " on" : "")}>
                <input type="checkbox" checked={!!attr.sort_alpha} onChange={(e) => api.adminSetSorting(attr.id, { sort_alpha: e.target.checked }).then(onReload)} />
                מיון התשובות לפי א-ב
              </label>
              {attr.sort_alpha && attr.allow_other !== false && (
                <label className="sort-other">
                  המקום של "אחר":
                  <select value={attr.other_position || "end"} onChange={(e) => api.adminSetSorting(attr.id, { other_position: e.target.value }).then(onReload)}>
                    <option value="end">בסוף</option>
                    <option value="start">בהתחלה</option>
                    <option value="sorted">לפי א-ב</option>
                  </select>
                </label>
              )}
              {attr.sort_alpha && <span className="muted" style={{ fontSize: 12 }}>📌 בתשובה: תמיד אחרונה / תמיד ראשונה / לפי המיון</span>}
            </div>
          )}
          <div className="chip-row">
            {shownValues.map((v) => (
              editingValueId === v.id ? (
                <InlineEdit key={v.id} initial={v.value} onSave={(t) => saveValueText(v, t)} onCancel={() => setEditingValueId(null)} />
              ) : (
                <span
                  className={"tag" + (selectMode ? " tag-select" : canDrag(v) ? " tag-drag" : "") + (dragId === v.id ? " dragging" : "") + (marked.has(v.id) ? " marked" : "")}
                  key={v.id}
                  data-sort-group={"values-" + attr.id}
                  data-sort-id={v.id}
                  onPointerDown={(e) => !selectMode && canDrag(v) && startDrag(e, v)}
                  onClick={() => selectMode && toggleMark(v.id)}
                >
                  {selectMode && <input type="checkbox" readOnly checked={marked.has(v.id)} style={{ width: "auto", margin: 0 }} />}
                  {v.value}
                  {v.detail_kind && <span className="detail-badge" title={"פותח שדה: " + (v.detail_prompt || "")}>+ תיאור</span>}
                  {attr.sort_alpha && v.pin && <span className="detail-badge">{v.pin === "start" ? "תמיד ראשונה" : "תמיד אחרונה"}</span>}
                  {v.followups?.length > 0 && <span className="detail-badge" title={v.followups.map((x) => x.name).join(", ")}>↳ {v.followups.length}</span>}
                  {!selectMode && (
                    <>
                      {attr.sort_alpha && onReload && (
                        <button type="button" className="tag-x" title="מקום קבוע: לחיצה עוברת בין תמיד אחרונה / תמיד ראשונה / לפי המיון" onClick={() => api.adminSetValuePin(v.id, NEXT_PIN[v.pin || ""]).then(onReload)}>📌</button>
                      )}
                      <button type="button" className="tag-x" title="שינוי הנוסח (התשובה נשארת אותה תשובה בהשוואות)" onClick={() => setEditingValueId(v.id)}>✎</button>
                      <button type="button" className="tag-x" title="שדה תיאור שנפתח למשתמש כשבוחרים בתשובה הזו" onClick={() => setDetailValueId(v.id)}>📝</button>
                      {onFollowupsChanged && (
                        <button type="button" className="tag-x" title="שאלות המשך: נשאלות רק כשבוחרים בתשובה הזו" onClick={() => setFollowupValueId(followupValueId === v.id ? null : v.id)}>↳</button>
                      )}
                      <button type="button" className="tag-x" title="הסר תשובה זו" onClick={() => onDeleteValue(v)}>✕</button>
                    </>
                  )}
                </span>
              )
            ))}
            {!attr.values.length && <span className="muted">אין ערכים מוגדרים עדיין</span>}
          </div>
          {followupValueId && attr.values.some((v) => v.id === followupValueId) && (
            <FollowupsEditor value={attr.values.find((v) => v.id === followupValueId)} onChanged={onFollowupsChanged} onClose={() => setFollowupValueId(null)} />
          )}
          {detailValue && (
            <DetailSettings
              key={detailValue.id}
              v={detailValue}
              onClose={() => setDetailValueId(null)}
              onSave={async (kind, prompt, required) => { await onSetValueDetail(detailValue, kind, prompt, required); setDetailValueId(null); }}
            />
          )}
          {attr.values.length > 1 && (
            <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
              {!selectMode && <button className="btn btn-sm" onClick={() => setSelectMode(true)}>☑ בחירה מרובה למחיקה</button>}
              {selectMode && (
                <>
                  <button className="btn btn-sm btn-pr" onClick={deleteMarked} disabled={!marked.size}>מחק את המסומנות ({marked.size})</button>
                  <button className="btn btn-sm" onClick={() => setMarked(new Set(attr.values.map((v) => v.id)))}>סמן הכל</button>
                  <button className="btn btn-sm" onClick={() => { setSelectMode(false); setMarked(new Set()); }}>ביטול</button>
                  <span className="muted" style={{ fontSize: 12 }}>לחצו על התשובות שברצונכם למחוק</span>
                </>
              )}
            </div>
          )}
          {attr.values.length > 1 && (
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
              {attr.sort_alpha ? "התשובות ממוינות לפי א-ב; תשובות עם מקום קבוע אפשר לגרור כדי לקבוע את הסדר ביניהן." : "ניתן לגרור תשובה כדי לשנות את הסדר (הימנית ביותר מוצגת ראשונה)."} ✎ משנה את הנוסח בלבד: דיווחים שכבר בחרו בתשובה יציגו את הנוסח החדש וימשיכו להיות מושווים אליה. 📝 מגדיר שדה תיאור שנפתח למשתמש כשבוחרים בתשובה ("+ תיאור" = מוגדר).
            </p>
          )}
          <div className="chip-add-row">
            <input
              type="text"
              placeholder='ערך חדש... (כמה ערכים: מפרידים בפסיק; ערך שיש בו פסיק — בתוך גרשיים "...")'
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") addValue(); }}
            />
            <button className="btn btn-sm btn-pr" onClick={addValue}>+ הוסף ערך</button>
          </div>
          {!copyOpen && (
            <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={openCopy}>📋 העתק תשובות מרשימה אחרת</button>
          )}
          {copyOpen && (
            <div style={{ marginTop: 10, padding: 10, border: "1px dashed var(--border2)", borderRadius: "var(--r)" }}>
              <label>מאיזו רשימה להעתיק? (התשובות יתווספו לרשימה הזו, בלי כפילויות)</label>
              <ListPicker lists={copyLists} value={copyFrom} onChange={setCopyFrom} excludeId={attr.id} choiceOnly />
              <div style={{ display: "flex", gap: 6, marginTop: 8, alignItems: "center" }}>
                <button className="btn btn-sm btn-pr" onClick={copyValues} disabled={!copyFrom}>העתק</button>
                <button className="btn btn-sm" onClick={() => setCopyOpen(false)}>סגור</button>
                {copyMsg && <span style={{ color: "#15803d", fontWeight: 600, fontSize: 13 }}>{copyMsg}</span>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Add one question (a copy of an existing one, or brand-new) to many items at once: tick items,
// pick the question, submit. Every ticked item gets its own independent copy.
// One numbered part of an item's page (demo layout): a header that opens and closes the body
function Section({ num, title, summary, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="adm-sec">
      <button className="adm-sechead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="adm-num">{num}</span>
        <span className="adm-sectitle">{title}</span>
        {!open && summary && <span className="adm-secsum">{summary}</span>}
        <span className={"adm-chev" + (open ? " open" : "")}>‹</span>
      </button>
      {open && <div className="adm-secbody">{children}</div>}
    </div>
  );
}

// The real report form inside the admin screen (an iframe on the form's own page, so it is always
// the same form the reporters get). It reloads itself a moment after anything in `changes` changes.
function FormPreview({ path, step, changes = [], title }) {
  const [tick, setTick] = useState(0);
  const [height, setHeight] = useState(600);
  const frame = useRef(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => setTick((n) => n + 1), 700);
    return () => clearTimeout(t);
  }, changes); // eslint-disable-line react-hooks/exhaustive-deps
  // grow the frame with the form, so the page has one scroll bar
  useEffect(() => {
    const id = setInterval(() => {
      const doc = frame.current?.contentDocument;
      const h = doc?.documentElement?.scrollHeight;
      if (h && Math.abs(h - height) > 4) setHeight(h);
    }, 500);
    return () => clearInterval(id);
  }, [height]);
  const src = `${window.location.pathname}#${path}${step ? `?step=${step}` : ""}`;
  return (
    <div className="admin-panel adm-preview">
      <div className="admin-panel-h" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span>תצוגה מקדימה</span>
        <button className="btn btn-sm" onClick={() => setTick((n) => n + 1)}>רענון</button>
      </div>
      <div className="admin-section">
        {title && <p className="muted" style={{ marginTop: 0 }}>{title}</p>}
        <iframe key={tick} ref={frame} src={src} title="תצוגה מקדימה של הטופס" style={{ height }} />
      </div>
    </div>
  );
}

const fmtDate = (d) => new Date(d).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric" });

// "דיווחים שהתקבלו": every report, newest first (the rep screen's list, up to 200), with a link to
// the rep screen and a permanent delete that asks for the backup password
function ReportsPanel() {
  const [rows, setRows] = useState(null);
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState(null);
  const load = () => api.searchReports({ ...(kind ? { type: kind } : {}), ...(q.trim() ? { q: q.trim() } : {}) }).then(setRows).catch(() => setError("טעינת הדיווחים נכשלה, נסו שוב."));
  useEffect(() => { load(); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(r) {
    if (!window.confirm(`למחוק לגמרי את דיווח מספר ${r.id} (${r.type === "lost" ? "אבדה" : "מציאה"}: ${r.item_name})?\nאי אפשר לבטל את המחיקה. גם התשובות, התמונות, פרטי הקשר וההתאמות של הדיווח יימחקו.`)) return;
    const password = window.prompt("כדי למחוק, הקלידו את סיסמת הגיבוי:");
    if (!password) return;
    try {
      await api.adminDeleteReport(r.id, password);
      setRows((prev) => prev.filter((x) => x.id !== r.id));
    } catch (e) {
      window.alert(e.message === "401" ? "הסיסמה שגויה. הדיווח לא נמחק." : e.message === "503" ? "עדיין לא הוגדרה סיסמת גיבוי בשרת, אי אפשר למחוק." : "המחיקה נכשלה, נסו שוב.");
    }
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel-h">דיווחים שהתקבלו {rows && `(${rows.length}${rows.length === 200 ? "+" : ""})`}</div>
      <div className="admin-section">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: "auto" }}>
            <option value="">אבדות ומציאות</option>
            <option value="lost">אבדות בלבד</option>
            <option value="found">מציאות בלבד</option>
          </select>
          <input type="text" style={{ flex: "1 1 200px", width: "auto" }} placeholder="חיפוש לפי פריט או תיאור..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
          <button className="btn" onClick={load}>חיפוש</button>
        </div>
        {error && <p className="err-text">{error}</p>}
        {!rows && !error && <div className="loading"><span className="spinner" /> טוען דיווחים...</div>}
        {rows && !rows.length && <p className="muted">אין דיווחים.</p>}
        {rows && rows.length > 0 && (
          <table className="adm-tbl">
            <thead>
              <tr><th>מספר</th><th>סוג</th><th>פריט</th><th>תאריך</th><th>מצב</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td><span className={"adm-kind " + r.type}>{r.type === "lost" ? "אבדה" : "מציאה"}</span></td>
                  <td>{r.item_name}<div className="muted" style={{ fontSize: 12 }}>{r.main_name} / {r.sub_name}</div></td>
                  <td>{fmtDate(r.created_at)}</td>
                  <td>{{ open: "פתוח", matched: "נמצאה התאמה", closed: "סגור" }[r.status] || r.status}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <a className="btn btn-sm" href={`#/rep?report=${r.id}&type=${r.type}`}>פתיחה במסך הנציגה</a>{" "}
                    <button className="btn btn-sm btn-da" onClick={() => remove(r)}>מחיקה</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function BulkAddPanel({ items, onClose }) {
  const [checked, setChecked] = useState(new Set());
  const [search, setSearch] = useState("");
  const [result, setResult] = useState(null);

  const q = search.trim().toLowerCase();
  const shown = q ? items.filter((it) => it.name.toLowerCase().includes(q)) : items;
  const grouped = {};
  for (const it of shown) (grouped[it.main_name + " / " + it.sub_name] ||= []).push(it);

  function toggle(ids, on) {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
    setResult(null);
  }

  async function submit({ existingId, payload }) {
    const ids = [...checked];
    if (existingId) await api.adminLinkAttribute(existingId, ids);
    else await api.adminCreateAttribute({ ...payload, item_ids: ids });
    setResult(`✓ השאלה נוספה ל-${ids.length} פריטים`);
    setChecked(new Set());
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel-h" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>☑️ הוספת שאלה לכמה פריטים בבת אחת</span>
        <button className="btn btn-sm" onClick={onClose}>סגור</button>
      </div>
      <div className="admin-section">
        <label>1. סמנו את הפריטים ({checked.size} נבחרו)</label>
        <div className="admin-search">
          <input type="text" placeholder="חיפוש פריט..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
          <button className="btn btn-sm" onClick={() => toggle(shown.map((it) => it.id), true)}>סמן את כל המוצגים ({shown.length})</button>
          <button className="btn btn-sm" onClick={() => setChecked(new Set())} disabled={!checked.size}>נקה בחירה</button>
        </div>
        <div className="admin-tree" style={{ maxHeight: 320, overflowY: "auto", border: "1px solid var(--border)", borderRadius: "var(--r)", marginBottom: 16 }}>
          {Object.entries(grouped).map(([group, its]) => (
            <div key={group}>
              <div className="admin-tree-group">{group}</div>
              {its.map((it) => (
                <label key={it.id} className="admin-tree-item" style={{ gap: 8, justifyContent: "flex-start", cursor: "pointer" }}>
                  <input type="checkbox" style={{ width: "auto", margin: 0 }} checked={checked.has(it.id)} onChange={(e) => toggle([it.id], e.target.checked)} />
                  <span>{it.name}</span>
                </label>
              ))}
            </div>
          ))}
          {!shown.length && <p className="muted" style={{ padding: 8 }}>לא נמצאו פריטים.</p>}
        </div>

        <label>2. בחרו את השאלה</label>
        <NewAttributeForm
          allowExisting
          alwaysOpen
          disabled={!checked.size}
          submitLabel={checked.size ? `+ הוסף ל-${checked.size} פריטים` : "סמנו פריטים קודם"}
          onSubmit={submit}
        />
        {result && <p style={{ color: "#15803d", fontWeight: 600 }}>{result}</p>}
      </div>
    </div>
  );
}

export default function Admin() {
  const [items, setItems] = useState([]);
  const [itemsLoaded, setItemsLoaded] = useState(false); // the first load can take a while when the server wakes up
  const [universal, setUniversal] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedUniversalId, setSelectedUniversalId] = useState(null);
  const [attrs, setAttrs] = useState([]);
  const [search, setSearch] = useState("");
  const [showNewItemForm, setShowNewItemForm] = useState(false);
  const [newItemMain, setNewItemMain] = useState(null);
  const [newItemSub, setNewItemSub] = useState(null);
  const [newItemName, setNewItemName] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false); // false | true (contact fields) | "texts" (fixed texts)
  const [tab, setTab] = useState("items"); // the top menu
  const [ordering, setOrdering] = useState(false); // the side list shows the categories for reordering
  const [openMains, setOpenMains] = useState(new Set()); // main categories opened in the side list

  function loadItems() { return api.adminListItems().then((r) => { setItems(r); setItemsLoaded(true); }); }
  function loadUniversal() { api.adminGetUniversalAttributes().then(setUniversal); }
  useEffect(() => {
    loadItems();
    loadUniversal();
    api.adminCategories().then(setCategories);
  }, []);

  async function selectItem(item) {
    setSelectedItem(item);
    setSelectedUniversalId(null);
    setBulkOpen(false);
    setContactsOpen(false);
    const a = await api.adminGetItemAttributes(item.id);
    setAttrs(a);
  }

  function selectUniversal(id) {
    setSelectedUniversalId(id);
    setSelectedItem(null);
    setBulkOpen(false);
    setContactsOpen(false);
  }

  async function reloadAfterCategoryChange(refreshCategories) {
    await loadItems();
    if (refreshCategories) await api.adminCategories().then(setCategories);
    if (selectedItem) {
      const fresh = await api.adminListItems();
      const updated = fresh.find((i) => i.id === selectedItem.id);
      if (updated) setSelectedItem(updated);
    }
  }

  async function setFlag(flag, checked) {
    const updated = await api.adminSetItemFlags(selectedItem.id, { [flag]: checked });
    setSelectedItem((prev) => ({ ...prev, ...updated }));
    setItems((prev) => prev.map((it) => (it.id === selectedItem.id ? { ...it, ...updated } : it)));
  }

  async function setWeight(attrId, weight) {
    await api.adminSetItemAttrWeight(selectedItem.id, attrId, weight);
    setAttrs((prev) => prev.map((a) => (a.id === attrId ? { ...a, weight } : a)));
  }

  async function setUniversalWeight(attrId, weight) {
    await api.adminSetUniversalWeight(attrId, weight);
    setUniversal((prev) => prev.map((a) => (a.id === attrId ? { ...a, weight } : a)));
  }

  async function setRequired(attrId, required) {
    await api.adminSetItemAttrRequired(selectedItem.id, attrId, required);
    setAttrs((prev) => prev.map((a) => (a.id === attrId ? { ...a, required } : a)));
  }

  async function setUniversalRequired(attrId, required) {
    await api.adminSetUniversalRequired(attrId, required);
    setUniversal((prev) => prev.map((a) => (a.id === attrId ? { ...a, required } : a)));
  }

  async function renameAttribute(attrId, name, fromUniversal) {
    await api.adminRenameAttribute(attrId, name);
    if (fromUniversal) setUniversal((prev) => prev.map((a) => (a.id === attrId ? { ...a, name } : a)));
    else setAttrs((prev) => prev.map((a) => (a.id === attrId ? { ...a, name } : a)));
  }

  async function addValue(attrId, value, fromUniversal) {
    const r = await api.adminAddValue(attrId, value);
    // keep "אחר..." values last, same as the server's ordering
    const isOther = (v) => v.value.startsWith("אחר");
    const patch = (a) => {
      if (a.id !== attrId) return a;
      const values = [...a.values.filter((v) => v.id !== r.id), { id: r.id, value }];
      return { ...a, values: [...values.filter((v) => !isOther(v)), ...values.filter(isOther)] };
    };
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
  }

  async function setType(attrId, input_type, max_select, fromUniversal) {
    try {
      await api.adminSetAttributeType(attrId, input_type, max_select);
    } catch {
      return window.alert("שמירת הסוג נכשלה, נסו שוב.");
    }
    const city = input_type === "city";
    const patch = (a) => (a.id === attrId ? { ...a, input_type: city ? "text" : input_type, is_city: city, max_select: city ? Math.min(3, Math.max(1, max_select || 1)) : max_select } : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
  }

  async function setAllowOther(attrId, allow_other) {
    await api.adminSetItemAttrAllowOther(selectedItem.id, attrId, allow_other);
    setAttrs((prev) => prev.map((a) => (a.id === attrId ? { ...a, allow_other } : a)));
  }

  async function setUniversalAllowOther(attrId, allow_other) {
    await api.adminSetUniversalAllowOther(attrId, allow_other);
    setUniversal((prev) => prev.map((a) => (a.id === attrId ? { ...a, allow_other } : a)));
  }

  async function reorderValues(attrId, values, fromUniversal) {
    const patch = (a) => (a.id === attrId ? { ...a, values } : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
    try {
      await api.adminReorderValues(attrId, values.map((v) => v.id));
    } catch {
      window.alert("שמירת הסדר נכשלה, נסו שוב.");
    }
  }

  // remove several answers in one go (one confirmation); resolves true when done
  async function deleteValues(attr, values, fromUniversal) {
    if (!window.confirm(`האם את/ה בטוח/ה שברצונך להסיר ${values.length} תשובות מהשאלה "${attr.name}"?\n${values.map((v) => v.value).join(", ")}`)) return false;
    await api.adminDeleteValues(values.map((v) => v.id));
    const gone = new Set(values.map((v) => v.id));
    const patch = (a) => (a.id === attr.id ? { ...a, values: a.values.filter((v) => !gone.has(v.id)) } : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
    return true;
  }

  async function setValueDetail(attrId, value, kind, prompt, required, fromUniversal) {
    await api.adminSetValueDetail(value.id, kind, prompt, required);
    const patch = (a) => (a.id === attrId
      ? { ...a, values: a.values.map((v) => (v.id === value.id ? { ...v, detail_kind: kind, detail_prompt: kind ? prompt : null, detail_required: required } : v)) }
      : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
  }

  async function hideItem() {
    if (!window.confirm(`למחוק את הפריט "${selectedItem.name}"?\nהפריט יוסתר מכל הרשימות. דיווחים קודמים עליו יישארו ויציגו אותו. אפשר להחזיר אותו בכל עת מתוך "פריטים מוסתרים".`)) return;
    await api.adminSetItemHidden(selectedItem.id, true);
    setSelectedItem(null);
    loadItems();
  }

  async function restoreItem(it) {
    await api.adminSetItemHidden(it.id, false);
    loadItems();
  }

  async function setUnits(multi_unit, max_units, units_prompt, units_hint, units_extras) {
    const updated = await api.adminSetItemFlags(selectedItem.id, { multi_unit, max_units, units_prompt, units_hint, units_extras });
    setSelectedItem((prev) => ({ ...prev, ...updated }));
    setItems((prev) => prev.map((it) => (it.id === selectedItem.id ? { ...it, ...updated } : it)));
  }

  // reword an answer in place — same id, so past reports and matching are unaffected
  async function renameValue(attrId, value, text, fromUniversal) {
    await api.adminRenameValue(value.id, text);
    const patch = (a) => (a.id === attrId ? { ...a, values: a.values.map((v) => (v.id === value.id ? { ...v, value: text } : v)) } : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
  }

  // a value used by past reports is hidden (not deleted) server-side — either way it leaves the list
  async function deleteValue(attr, value, fromUniversal) {
    if (!window.confirm(`האם את/ה בטוח/ה שברצונך להסיר את התשובה "${value.value}" מהשאלה "${attr.name}"?`)) return;
    try {
      await api.adminDeleteValue(value.id);
    } catch {
      window.alert("ההסרה נכשלה, נסו שוב.");
      return;
    }
    const patch = (a) => (a.id === attr.id ? { ...a, values: a.values.filter((v) => v.id !== value.id) } : a);
    if (fromUniversal) setUniversal((prev) => prev.map(patch));
    else setAttrs((prev) => prev.map(patch));
  }

  async function addItemAttribute({ existingId, payload }) {
    if (existingId) await api.adminLinkAttribute(existingId, [selectedItem.id]);
    else await api.adminCreateAttribute({ ...payload, item_id: selectedItem.id });
    const a = await api.adminGetItemAttributes(selectedItem.id);
    setAttrs(a);
  }

  async function addUniversalAttribute({ payload }) {
    await api.adminCreateAttribute({ ...payload, universal: true });
    loadUniversal();
  }

  async function copyValuesInto(attrId, fromId, fromUniversal) {
    const r = await api.adminCopyValues(attrId, fromId);
    if (fromUniversal) loadUniversal();
    else setAttrs(await api.adminGetItemAttributes(selectedItem.id));
    return r.count;
  }

  async function removeItemAttribute(attr) {
    if (!window.confirm(`האם את/ה בטוח/ה שברצונך למחוק את השאלה "${attr.name}" מהפריט "${selectedItem.name}"?`)) return;
    await api.adminRemoveItemAttribute(selectedItem.id, attr.id);
    setAttrs((prev) => prev.filter((a) => a.id !== attr.id));
  }

  async function deleteAttributeEntirely(attrId, fromUniversal) {
    const attr = (fromUniversal ? universal : attrs).find((a) => a.id === attrId);
    if (!window.confirm(`האם את/ה בטוח/ה שברצונך למחוק את שאלת הבסיס "${attr?.name}"?\nהיא לא תופיע יותר בדיווחים, והתשובות שניתנו לה בדיווחים קיימים יימחקו.`)) return;
    await api.adminDeleteAttribute(attrId);
    if (fromUniversal) {
      setUniversal((prev) => prev.filter((a) => a.id !== attrId));
      if (selectedUniversalId === attrId) setSelectedUniversalId(null);
    } else {
      setAttrs((prev) => prev.filter((a) => a.id !== attrId));
    }
  }

  async function createItem() {
    if (!newItemSub || !newItemName.trim()) return;
    await api.adminCreateItem({ sub_id: newItemSub, name: newItemName.trim() });
    setNewItemName("");
    setNewItemMain(null);
    setNewItemSub(null);
    setShowNewItemForm(false);
    await loadItems();
  }

  const newItemSubs = categories.find((m) => m.id === newItemMain)?.subs || [];
  const selectedUniversal = universal.find((a) => a.id === selectedUniversalId);

  const visibleItems = items.filter((it) => !it.is_hidden);
  const { shown: sortedUniversal, startDrag: startUniversalDrag, dragId: draggingUniversal } = usePointerSort(universal, "universal", async (next) => {
    setUniversal(next);
    await api.adminReorderUniversal(next.map((a) => a.id));
  });
  const { shown: sortedQuestions, startDrag: startQuestionDrag, dragId: draggingQuestion } = usePointerSort(attrs, "questions", async (next) => {
    setAttrs(next);
    await api.adminReorderQuestions(selectedItem.id, next.map((a) => a.id));
  });
  const hiddenItems = items.filter((it) => it.is_hidden);
  const q = search.trim().toLowerCase();
  const filteredItems = q ? visibleItems.filter((it) => it.name.toLowerCase().includes(q)) : visibleItems;
  const TABS = [
    { id: "items", label: "פריטים" },
    { id: "universal", label: "שאלות כלליות" },
    { id: "contacts", label: "פרטי קשר" },
    { id: "texts", label: "נוסחים" },
    { id: "reports", label: "דיווחים שהתקבלו" },
    { id: "settings", label: "הגדרות וגיבוי" },
  ];
  // the side list: main category → its items, in the admin's order; a search opens every group
  const tree = [];
  for (const it of filteredItems) {
    let main = tree.find((m) => m.name === it.main_name);
    if (!main) tree.push((main = { name: it.main_name, items: [] }));
    main.items.push(it);
  }
  const place = new Map(); // categories hold the newest order, also right after a move
  categories.forEach((m, i) => { place.set(m.name, i); m.subs.forEach((s, j) => place.set(s.id, j)); });
  const byPlace = (key) => (a, b) => (place.get(key(a)) ?? 0) - (place.get(key(b)) ?? 0);
  tree.sort(byPlace((m) => m.name));
  tree.forEach((m) => m.items.sort(byPlace((it) => it.sub_id)));
  const mainOpen = (name) => !!q || openMains.has(name) || selectedItem?.main_name === name;
  const toggleMain = (name) => setOpenMains((prev) => { const n = new Set(prev); n.has(name) ? n.delete(name) : n.add(name); return n; });
  const openTab = (id) => { setTab(id); setBulkOpen(false); };

  return (
    <div className="adm">
      <nav className="adm-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => openTab(t.id)}>{t.label}</button>
        ))}
      </nav>

      {tab === "items" && (
        <div className="adm-wrap">
          {/* reports waiting for the admin ("אחר" items / answers); each panel shows only when it has rows */}
          <div className="adm-full">
            <OtherItemsPanel onCatalogChanged={loadItems} />
            <OtherAnswersPanel />
          </div>
          <aside className="adm-side">
            <div className="adm-side-head"><b>פריטים</b><span className="muted">{visibleItems.length} פריטים</span></div>
            <button className={"btn btn-sm" + (ordering ? " btn-pr" : "")} onClick={() => setOrdering(!ordering)} disabled={!categories.length}>
              {ordering ? "סיום הסידור" : "שינוי הסדר"}
            </button>
            {ordering && (
              <CategoryOrderPanel
                categories={categories} setCategories={setCategories} items={items} setItems={setItems}
                reload={() => Promise.all([loadItems(), api.adminCategories().then(setCategories)])}
              />
            )}
            {!ordering && <input type="text" placeholder="חיפוש פריט..." value={search} onChange={(e) => setSearch(e.target.value)} />}
            {!ordering && <div className="adm-tree">
              {tree.map((m) => (
                <div key={m.name}>
                  <button className="adm-cat" onClick={() => toggleMain(m.name)}>
                    <span className={"adm-chev" + (mainOpen(m.name) ? " open" : "")}>‹</span>
                    <span>{m.name}</span>
                    <span className="adm-count">{m.items.length}</span>
                  </button>
                  {mainOpen(m.name) && (
                    <div className="adm-kids">
                      {m.items.map((it) => (
                        <button key={it.id} title={it.sub_name} className={"adm-kid" + (selectedItem?.id === it.id ? " on" : "")} onClick={() => selectItem(it)}>
                          {it.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {!itemsLoaded && <div className="loading"><span className="spinner" /> טוען פריטים...</div>}
              {itemsLoaded && !tree.length && <p className="muted" style={{ padding: 8 }}>לא נמצאו פריטים.</p>}
            </div>}
            {!showNewItemForm && <button className="admin-add-btn" onClick={() => setShowNewItemForm(true)}>+ פריט חדש</button>}
            {showNewItemForm && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <select value={newItemMain || ""} onChange={(e) => { setNewItemMain(Number(e.target.value) || null); setNewItemSub(null); }}>
                  <option value="">— קטגוריה —</option>
                  {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <select value={newItemSub || ""} onChange={(e) => setNewItemSub(Number(e.target.value) || null)} disabled={!newItemMain}>
                  <option value="">— תת-קטגוריה —</option>
                  {newItemSubs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <input type="text" value={newItemName} onChange={(e) => setNewItemName(e.target.value)} placeholder="שם הפריט..." />
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-sm btn-pr" style={{ flex: 1 }} onClick={createItem} disabled={!newItemSub || !newItemName.trim()}>+ הוסף</button>
                  <button className="btn btn-sm" onClick={() => setShowNewItemForm(false)}>ביטול</button>
                </div>
              </div>
            )}
            <button className="admin-add-btn" onClick={() => { setBulkOpen(true); setSelectedItem(null); }}>הוספת שאלה לכמה פריטים</button>
            {hiddenItems.length > 0 && (
              <details>
                <summary className="muted" style={{ cursor: "pointer" }}>פריטים מוסתרים ({hiddenItems.length})</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                  {hiddenItems.map((it) => (
                    <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <span>{it.name} <span className="muted">({it.sub_name})</span></span>
                      <button className="btn btn-sm btn-soft" onClick={() => restoreItem(it)}>החזר</button>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </aside>

          <main className="adm-main">
            {bulkOpen && <BulkAddPanel items={visibleItems} onClose={() => setBulkOpen(false)} />}

            {!bulkOpen && !selectedItem && (
              <div className="admin-panel">
                <div className="admin-empty">
                  <div>בחרו פריט מהרשימה בצד כדי לערוך אותו.</div>
                </div>
              </div>
            )}

            {!bulkOpen && selectedItem && (
              <>
                <div className="adm-itemhead">
                  <div>
                    <div className="muted">{selectedItem.main_name} / {selectedItem.sub_name}</div>
                    <h1>{selectedItem.name}</h1>
                  </div>
                  <button className="btn btn-sm btn-soft" onClick={hideItem} title="הפריט יוסתר מכל הרשימות; דיווחים קודמים יישארו">מחיקת פריט</button>
                </div>

                <Section num={1} title="קטגוריה" summary={`${selectedItem.main_name} / ${selectedItem.sub_name}`}>
                  <CategoryEditor item={selectedItem} categories={categories} onMoved={reloadAfterCategoryChange} />
                </Section>

                <Section
                  num={2}
                  title="מכיל, מוכל, סמוך"
                  summary={[
                    selectedItem.can_contain_items && "מכיל פריטים",
                    selectedItem.can_be_contained && "יכול להיות בתוך משהו",
                    selectedItem.can_have_nearby && "פריטים בסמוך",
                  ].filter(Boolean).join(" · ") || "כבוי"}
                >
                  <div className="flag-grid">
                    <label className="flag-chip">
                      <input type="checkbox" checked={!!selectedItem.can_contain_items} onChange={(e) => setFlag("can_contain_items", e.target.checked)} />
                      "האם היו דברים בתוך הפריט?" (2–5 פריטים)
                    </label>
                    <label className="flag-chip">
                      <input type="checkbox" checked={!!selectedItem.can_be_contained} onChange={(e) => setFlag("can_be_contained", e.target.checked)} />
                      "האם היה בתוך משהו?"
                    </label>
                    <label className="flag-chip">
                      <input type="checkbox" checked={!!selectedItem.can_have_nearby} onChange={(e) => setFlag("can_have_nearby", e.target.checked)} />
                      "פריטים נוספים בסמוך?"
                    </label>
                  </div>
                  <ItemContainersEditor item={selectedItem} items={visibleItems} />
                </Section>

                <Section num={3} title="כמות" summary={selectedItem.multi_unit ? `עד ${selectedItem.max_units || 5} יחידות` : "יחידה אחת"}>
                  {/* multi-unit: the option, its max and its wording live in one box so they read as one setting */}
                  <div className={"units-box" + (selectedItem.multi_unit ? " on" : "")}>
                    <label className="units-box-head">
                      <input type="checkbox" checked={!!selectedItem.multi_unit} onChange={(e) => setUnits(e.target.checked, selectedItem.max_units || 5)} />
                      אפשר לדווח כמה יחידות, כל אחת עם תיאור משלה
                    </label>
                    {selectedItem.multi_unit && (
                      <div className="units-box-body">
                        <label style={{ display: "flex", alignItems: "center", gap: 6, margin: 0 }}>
                          מספר יחידות מקסימלי:
                          <input
                            type="number"
                            min={2}
                            max={20}
                            value={selectedItem.max_units || 5}
                            onChange={(e) => setUnits(true, Number(e.target.value))}
                            style={{ width: 64, padding: "4px 6px" }}
                          />
                        </label>
                        <UnitsPromptField
                          key={selectedItem.id}
                          initial={selectedItem.units_prompt || ""}
                          onSave={(text) => setUnits(true, selectedItem.max_units || 5, text)}
                        />
                        <UnitsPromptField
                          key={selectedItem.id + "-hint"}
                          needed={false}
                          label='הערה שמופיעה מתחת לשאלה כשבוחרים יותר מאחת (לא חובה; למשל: "יש לתאר כל צמיד בנפרד")'
                          placeholder="כתבו את ההערה..."
                          initial={selectedItem.units_hint || ""}
                          onSave={(text) => setUnits(true, selectedItem.max_units || 5, undefined, text)}
                        />
                        <UnitsExtrasEditor
                          list={selectedItem.units_extras || []}
                          onSave={(list) => setUnits(true, selectedItem.max_units || 5, undefined, undefined, list)}
                        />
                      </div>
                    )}
                  </div>
                </Section>

                <Section num={4} title="מאפייני הפריט" summary={attrs.length ? `${attrs.length} שאלות` : "אין שאלות"} defaultOpen>
                  <div className="muted" style={{ fontWeight: 600, color: "var(--text)" }}>שאלות לתיאור הפריט</div>
                  {!attrs.length && <p className="muted" style={{ margin: 0 }}>לפריט זה אין שאלות מוגדרות.</p>}
                  {sortedQuestions.map((a) => (
                    <QuestionCard
                      key={a.id}
                      collapsible
                      attr={a}
                      sortProps={{ "data-sort-group": "questions", "data-sort-id": a.id }}
                      dragging={draggingQuestion === a.id}
                      dragHandle={<span className="drag-handle" title="גרירה לשינוי הסדר" onPointerDown={(e) => startQuestionDrag(e, a)}>⠿</span>}
                      onDeleteValues={(vals) => deleteValues(a, vals, false)}
                      onSetValueDetail={(v, k, p, r) => setValueDetail(a.id, v, k, p, r, false)}
                      onRename={(name) => renameAttribute(a.id, name, false)}
                      onSetWeight={(w) => setWeight(a.id, w)}
                      onSetRequired={(r) => setRequired(a.id, r)}
                      onSetAllowOther={(on) => setAllowOther(a.id, on)}
                      onSetType={(t, m) => setType(a.id, t, m, false)}
                      onAddValue={(v) => addValue(a.id, v, false)}
                      onDeleteValue={(v) => deleteValue(a, v, false)}
                      onReorderValues={(values) => reorderValues(a.id, values, false)}
                      onRenameValue={(v, t) => renameValue(a.id, v, t, false)}
                      onCopyValues={(fromId) => copyValuesInto(a.id, fromId, false)}
                      onFollowupsChanged={() => api.adminGetItemAttributes(selectedItem.id).then(setAttrs)}
                      onReload={() => api.adminGetItemAttributes(selectedItem.id).then(setAttrs)}
                      topExtra={
                        <ConditionsEditor
                          compact
                          attr={a}
                          candidates={attrs}
                          onSave={async (conditions) => {
                            const r = await api.adminSetItemConditions(selectedItem.id, a.id, conditions);
                            setAttrs((prev) => prev.map((x) => (x.id === a.id ? { ...x, conditions: r.conditions } : x)));
                          }}
                        />
                      }
                      onDelete={() => removeItemAttribute(a)}
                    />
                  ))}
                  <NewAttributeForm allowExisting onSubmit={addItemAttribute} />
                  <CopyQuestionsPanel item={selectedItem} items={visibleItems} onDone={() => api.adminGetItemAttributes(selectedItem.id).then(setAttrs)} />
                </Section>

                <FormPreview path={`/preview/${selectedItem.id}`} changes={[selectedItem, attrs]} title={`כך המדווח רואה את הטופס אחרי שבחר ${selectedItem.name}.`} />
              </>
            )}
          </main>
        </div>
      )}

      {tab === "universal" && (
        <div className="adm-wrap">
          <aside className="adm-side">
            <div className="adm-side-head"><b>שאלות כלליות</b><span className="muted">נשאלות בכל דיווח</span></div>
            <div className="adm-tree">
              {sortedUniversal.map((a) => (
                <div
                  key={a.id}
                  data-sort-group="universal"
                  data-sort-id={a.id}
                  onPointerDown={(e) => startUniversalDrag(e, a)}
                  className={"admin-tree-item" + (selectedUniversalId === a.id ? " act" : "") + (draggingUniversal === a.id ? " dragging" : "")}
                  onClick={() => selectUniversal(a.id)}
                  title="לחיצה לעריכה, גרירה לשינוי הסדר"
                >
                  <span className="muted" style={{ cursor: "grab" }}>⠿</span>
                  <span style={{ flex: 1, marginInlineStart: 6 }}>{a.name}</span>
                  {!!a.required && <span className="badge badge-wa">חובה</span>}
                  {!!a.conditions && <span className="badge badge-gray" title={"תוצג רק אם " + describeConditions(a.conditions, universal)}>בתנאי</span>}
                </div>
              ))}
            </div>
            <NewAttributeForm onSubmit={addUniversalAttribute} />
          </aside>
          <main className="adm-main">
            {!selectedUniversal && (
              <div className="admin-panel">
                <div className="admin-empty"><div>בחרו שאלה מהרשימה בצד כדי לערוך אותה.</div></div>
              </div>
            )}
            {selectedUniversal && (
              <div className="admin-panel">
                <div className="admin-panel-h">עריכת שאלה כללית</div>
                <div className="admin-section">
                  <ConditionsEditor
                    key={selectedUniversal.id}
                    attr={selectedUniversal}
                    candidates={universal}
                    onSave={async (conditions) => {
                      const r = await api.adminSetUniversalConditions(selectedUniversal.id, conditions);
                      setUniversal((prev) => prev.map((a) => (a.id === selectedUniversal.id ? { ...a, conditions: r.conditions } : a)));
                    }}
                  />
                  <QuestionCard
                    attr={selectedUniversal}
                    onRename={(name) => renameAttribute(selectedUniversal.id, name, true)}
                    onSetWeight={(w) => setUniversalWeight(selectedUniversal.id, w)}
                    onSetRequired={(r) => setUniversalRequired(selectedUniversal.id, r)}
                    onSetAllowOther={(on) => setUniversalAllowOther(selectedUniversal.id, on)}
                    onSetType={(t, m) => setType(selectedUniversal.id, t, m, true)}
                    onAddValue={(v) => addValue(selectedUniversal.id, v, true)}
                    onDeleteValue={(v) => deleteValue(selectedUniversal, v, true)}
                    onDeleteValues={(vals) => deleteValues(selectedUniversal, vals, true)}
                    onSetValueDetail={(v, k, p, r) => setValueDetail(selectedUniversal.id, v, k, p, r, true)}
                    onReorderValues={(values) => reorderValues(selectedUniversal.id, values, true)}
                    onRenameValue={(v, t) => renameValue(selectedUniversal.id, v, t, true)}
                    onCopyValues={(fromId) => copyValuesInto(selectedUniversal.id, fromId, true)}
                    onFollowupsChanged={loadUniversal}
                    onReload={loadUniversal}
                    onDelete={() => deleteAttributeEntirely(selectedUniversal.id, true)}
                  />
                </div>
              </div>
            )}
            <FormPreview path="/preview" step={2} changes={[universal]} title="כך נראה שלב &quot;מיקום ותאריך&quot; בטופס. כדי לראות את שאלות הפריט, בחרו פריט בשלב הראשון." />
          </main>
        </div>
      )}

      {tab === "contacts" && (
        <div className="adm-single">
          <ContactFieldsPanel />
          <FormPreview path="/preview" step={3} title="כך נראה שלב &quot;פרטי קשר&quot; בטופס." />
        </div>
      )}

      {tab === "texts" && (
        <div className="adm-single">
          <UiTextsPanel />
          <FormPreview path="/preview" title="תצוגה מקדימה של הטופס. בחרו פריט כדי לראות את הנוסחים במקומם. אחרי שמירת נוסח לוחצים על &quot;רענון&quot;." />
        </div>
      )}

      {tab === "reports" && (
        <div className="adm-single">
          <ReportsPanel />
        </div>
      )}

      {tab === "settings" && (
        <div className="adm-single">
          <div className="admin-panel">
            <div className="admin-panel-h">גיבוי</div>
            <div className="admin-section">
              <p className="muted" style={{ marginTop: 0 }}>הורדת קובץ עם כל הנתונים של האתר: הפריטים, השאלות והדיווחים. ההורדה מבקשת את סיסמת הגיבוי.</p>
              <BackupButton />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
