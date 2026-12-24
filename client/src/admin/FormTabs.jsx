// The admin tabs about the report form itself: fixed wording and order, contact fields, settings
import { useEffect, useState } from "react";
import { api } from "../api";
import { ask, askFor, tell } from "../dialog";
import { BLOCKS, GROUPS, withDefaults } from "../settings";
import { UI_TEXT_GROUPS } from "../uiTexts";
import { Check, InlineEdit, ItemSelect, PlusButton, SavedField, TrashButton, usePointerSort } from "./ui";

// the form's settings, and a way to change one of them
export function useSettings() {
  const [saved, setSaved] = useState(null);
  const load = () => api.getSettings().then(setSaved);
  useEffect(() => { load(); }, []);
  async function set(key, value) {
    setSaved((s) => ({ ...s, [key]: value }));
    try { await api.adminSetSetting(key, value); } catch { tell("השמירה נכשלה, נסו שוב."); load(); }
  }
  return [saved && withDefaults(saved), set];
}

function Panel({ title, note, children }) {
  return (
    <div className="admin-panel">
      <div className="admin-panel-h">{title}</div>
      <div className="admin-section">
        {note && <p className="muted" style={{ marginTop: 0 }}>{note}</p>}
        {children}
      </div>
    </div>
  );
}

function PartsOrder({ order, names, onChange }) {
  const step = (i, by) => { const next = [...order]; next.splice(i + by, 0, next.splice(i, 1)[0]); onChange(next); };
  return order.map((key, i) => (
    <div className="adm-order-row boxed" key={key}>
      <span className="adm-num sm">{i + 1}</span>
      <span className="adm-order-name">{names[key]}</span>
      <button type="button" className="adm-order-btn" aria-label={`להעלות את ${names[key]}`} title="להעלות" disabled={i === 0} onClick={() => step(i, -1)}>↑</button>
      <button type="button" className="adm-order-btn" aria-label={`להוריד את ${names[key]}`} title="להוריד" disabled={i === order.length - 1} onClick={() => step(i, 1)}>↓</button>
    </div>
  ));
}

function TextRow({ def, saved, onSaved }) {
  const current = saved || def.default;
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  const dirty = text.trim() !== current;
  async function save(value) {
    const original = !value || value === def.default; // an emptied text goes back to the original
    if (!(await ask(original ? `לחזור לנוסח המקורי "${def.default}"?` : "לשמור את הנוסח החדש?"))) return;
    try { await api.adminSetUiText(def.key, original ? "" : value); } catch { return tell("השמירה נכשלה, נסו שוב."); }
    setText(original ? def.default : value);
    onSaved(def.key, original ? undefined : value);
  }
  return (
    <div className="fld">
      <label htmlFor={"tx-" + def.key}>{def.where}</label>
      <div className="text-row">
        <input id={"tx-" + def.key} type="text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && dirty) save(text.trim()); if (e.key === "Escape") setText(current); }} />
        {dirty && <button type="button" className="btn btn-sm btn-pr" onClick={() => save(text.trim())}>שמירה</button>}
        {dirty && <button type="button" className="btn btn-sm" onClick={() => setText(current)}>ביטול</button>}
      </div>
      {!dirty && saved && <div className="muted">הנוסח המקורי: "{def.default}" <button type="button" className="link-btn" onClick={() => save(def.default)}>חזרה אליו</button></div>}
    </div>
  );
}

export function TextsTab({ texts, setTexts }) {
  const [settings, setSetting] = useSettings();
  return (
    <>
      <Panel title="סדר הקבוצות בטופס" note={'השאלה "אבדה או מציאה?" תמיד ראשונה. אחריה הקבוצות לפי הסדר כאן.'}>
        {settings && <PartsOrder order={settings.group_order} names={GROUPS} onChange={(v) => setSetting("group_order", v)} />}
      </Panel>
      <Panel title="סדר החלקים בקבוצת הפריט" note="באיזה סדר המדווח יראה את החלקים, אחרי שבחר פריט.">
        {settings && <PartsOrder order={settings.block_order} names={BLOCKS} onChange={(v) => setSetting("block_order", v)} />}
      </Panel>
      {UI_TEXT_GROUPS.map((g, i) => (
        <Panel key={g.title} title={g.title} note={i === 0 ? "כאן משנים כל משפט קבוע שהמדווח רואה. [פריט] מוחלף לבד בשם הפריט, ו-[מספר] במספר הפריט ברשימה. אם מוחקים את כל הטקסט, חוזר הנוסח המקורי." : ""}>
          {texts && g.texts.map((def) => <TextRow key={def.key} def={def} saved={texts[def.key]} onSaved={(key, value) => setTexts((p) => ({ ...p, [key]: value }))} />)}
        </Panel>
      ))}
    </>
  );
}

const CONTACT_TYPES = { text: "טקסט", tel: "טלפון (נבדק שהמספר תקין)", email: "אימייל (נבדק שהכתובת תקינה)", list: "בחירה מתוך רשימה" };

// The "פרטי קשר" fields of the form. A deleted field stays in the reports that already have it.
export function ContactFieldsTab() {
  const [fields, setFields] = useState([]);
  const [editing, setEditing] = useState(null); // field id, or "options-<id>" while adding a choice
  const load = () => api.adminContactFields().then(setFields);
  useEffect(() => { load(); }, []);
  const { shown, startDrag, dragId } = usePointerSort(fields, "contact-fields", async (next) => {
    setFields(next);
    await api.adminReorderContactFields(next.map((x) => x.id));
  });
  async function update(f, patch) {
    try { await api.adminUpdateContactField(f.id, patch); } catch { tell("השמירה נכשלה, נסו שוב."); }
    setEditing(null);
    load();
  }
  async function setType(f, type) {
    if (type !== "list") return update(f, { field_type: type, options: [] });
    const r = await askFor(`התשובות לבחירה ב"${f.label}"`, { placeholder: "תשובה ראשונה" });
    if (r) update(f, { field_type: "text", options: [r.text] });
  }
  async function add() {
    const r = await askFor("שדה חדש", { placeholder: 'שם השדה, למשל "כתובת"' });
    if (!r) return;
    try { await api.adminAddContactField({ label: r.text, field_type: "text" }); } catch { tell("השמירה נכשלה, נסו שוב."); }
    load();
  }
  return (
    <Panel title="פרטי קשר בטופס הדיווח" note="השדות שהמדווח ממלא. לחיצה על שם משנה אותו, וגרירה משנה את הסדר.">
      {shown.map((f) => (
        <div key={f.id} data-sort-group="contact-fields" data-sort-id={f.id} className={"q-box" + (dragId === f.id ? " dragging" : "")}>
          <div className="q-head contact">
            <span className="drag-handle" title="לשינוי הסדר גוררים" onPointerDown={(e) => startDrag(e, f)}>⠿</span>
            <span className="q-toggle">
              {editing === f.id
                ? <InlineEdit initial={f.label} width={200} onCancel={() => setEditing(null)} onSave={(label) => update(f, { label })} />
                : <button type="button" className="q-name" title="לחיצה לשינוי השם" onClick={() => setEditing(f.id)}>{f.label}</button>}
            </span>
            <select value={f.options?.length ? "list" : f.field_type} aria-label={`סוג השדה ${f.label}`} style={{ width: "auto" }} onChange={(e) => setType(f, e.target.value)}>
              {Object.entries(CONTACT_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <Check checked={f.required} onChange={(required) => update(f, { required })}>חובה</Check>
            <TrashButton label={`מחיקת השדה ${f.label}`} onClick={async () => { if (await ask(`האם אתה בטוח שברצונך למחוק את השדה "${f.label}"?`, { note: "בדיווחים קודמים הוא יישאר." })) update(f, { active: false }); }} />
          </div>
          {f.options?.length > 0 && (
            <div className="answers" style={{ padding: "0 14px 12px" }}>
              {f.options.map((o) => (
                <span className="achip" key={o}><span className="atext">{o}</span>
                  {f.options.length > 1 && <button type="button" className="aic x" title="מחיקה" aria-label={`מחיקת ${o}`} onClick={() => update(f, { options: f.options.filter((x) => x !== o) })}>×</button>}
                </span>
              ))}
              {editing === "options-" + f.id
                ? <InlineEdit placeholder="תשובה חדשה" onCancel={() => setEditing(null)} onSave={(o) => update(f, { options: [...f.options, o] })} />
                : <PlusButton label="הוספת תשובה" onClick={() => setEditing("options-" + f.id)} />}
            </div>
          )}
        </div>
      ))}
      <button type="button" className="admin-add-btn" onClick={add}>+ שדה חדש</button>
    </Panel>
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
      tell(e.message === "401" ? "הסיסמה שגויה." : e.message === "503" ? "עדיין לא הוגדרה סיסמת גיבוי בשרת." : "הגיבוי נכשל, הקובץ לא ירד. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }
  return <button type="button" className="btn btn-soft" onClick={download} disabled={busy}>{busy ? "מכין גיבוי..." : "הורדת גיבוי מלא (קובץ SQL)"}</button>;
}

export function SettingsTab({ items }) {
  const [settings, setSetting] = useSettings();
  const detail = settings?.inside_detail || [];
  return (
    <>
      <Panel title="הגדרות הטופס">
        {settings && <div className="fld num wide"><label>לבקש תיאור לכל פריט בתכולה כשיש עד</label><SavedField type="number" min={0} max={20} value={settings.describe_up_to} onSave={(n) => setSetting("describe_up_to", Math.max(0, Math.min(20, n)))} /></div>}
      </Panel>
      <Panel title="פריטים שמקבלים את כל השאלות" note="כשהמדווח רושם פריטים נוספים שהיו בתוך אותו דבר, נשאל את כל השאלות רק על הפריטים שברשימה הזו. על כל פריט אחר מספיק השם.">
        <div className="answers">
          {detail.map((id) => items.find((it) => it.id === id)).filter(Boolean).map((it) => (
            <span className="achip" key={it.id}><span className="atext">{it.name}</span><button type="button" className="aic x" title="הסרה" aria-label={`הסרת ${it.name}`} onClick={() => setSetting("inside_detail", detail.filter((x) => x !== it.id))}>×</button></span>
          ))}
        </div>
        <div className="fld" style={{ maxWidth: 320, marginTop: 12 }}><label>הוספת פריט לרשימה</label><ItemSelect items={items.filter((it) => !it.is_hidden && !detail.includes(it.id))} value={null} onChange={(id) => setSetting("inside_detail", [...detail, id])} /></div>
      </Panel>
      <Panel title="גיבוי" note="הורדת קובץ עם כל הנתונים של האתר: הפריטים, השאלות והדיווחים. ההורדה מבקשת את סיסמת הגיבוי.">
        <BackupButton />
      </Panel>
    </>
  );
}
