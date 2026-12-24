import { useEffect, useRef, useState } from "react";
import { CategoriesTab } from "../admin/CategoriesTab";
import { ContactFieldsTab, SettingsTab, TextsTab } from "../admin/FormTabs";
import { ItemList, addCategory } from "../admin/ItemList";
import { ItemPage } from "../admin/ItemPage";
import { QUESTION_TYPES, QuestionList, parseValuesInput, startsWithOther } from "../admin/QuestionEditor";
import { api } from "../api";
import { DialogHost, ask, tell } from "../dialog";

const TABS = [
  { id: "items", label: "פריטים" },
  { id: "categories", label: "קטגוריות" },
  { id: "universal", label: "שאלות כלליות" },
  { id: "contacts", label: "פרטי קשר" },
  { id: "texts", label: "נוסחים וסדר" },
  { id: "reports", label: "דיווחים שהתקבלו" },
  { id: "settings", label: "הגדרות וגיבוי" },
];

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
    if (!(await ask(`למחוק לגמרי את דיווח מספר ${r.id} (${r.type === "lost" ? "אבדה" : "מציאה"}: ${r.item_name})?`, { note: "אי אפשר לבטל את המחיקה. גם התשובות, התמונות, פרטי הקשר וההתאמות של הדיווח יימחקו." }))) return;
    const password = window.prompt("כדי למחוק, הקלידו את סיסמת הגיבוי:");
    if (!password) return;
    try {
      await api.adminDeleteReport(r.id, password);
      setRows((prev) => prev.filter((x) => x.id !== r.id));
    } catch (e) {
      tell(e.message === "401" ? "הסיסמה שגויה. הדיווח לא נמחק." : e.message === "503" ? "עדיין לא הוגדרה סיסמת גיבוי בשרת, אי אפשר למחוק." : "המחיקה נכשלה, נסו שוב.");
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

// "מעיל / צבע" or "שאלת בסיס / אזור ארץ"
function listLabel(a) {
  return (a.scope === "universal" ? "שאלת בסיס" : a.item_names[0] || "—") + " / " + a.name;
}

// searchable dropdown over every question in the system (one per item, plus base questions)
function ListPicker({ lists, value, onChange }) {
  const [q, setQ] = useState("");
  const query = q.trim();
  const options = lists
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

// The question to add: a copy of an existing one, answers included, or a brand-new one
// onSubmit gets { existingId } or { payload: {name, input_type, values} }.
function NewQuestionForm({ onSubmit, submitLabel, disabled }) {
  const [mode, setMode] = useState("existing");
  const [existing, setExisting] = useState([]);
  const [existingId, setExistingId] = useState(null);
  const [name, setName] = useState("");
  const [inputType, setInputType] = useState("single");
  const [valuesText, setValuesText] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.adminListAttributes().then(setExisting); }, []);

  const hasAnswers = ["single", "select", "multi"].includes(inputType);
  const ready = mode === "existing" ? !!existingId : !!name.trim();

  async function submit() {
    if (!ready || disabled) return;
    setBusy(true);
    try {
      if (mode === "existing") {
        await onSubmit({ existingId });
      } else {
        const values = hasAnswers ? parseValuesInput(valuesText) : [];
        await onSubmit({ payload: { name: name.trim(), input_type: inputType, values: values.filter((v) => !startsWithOther(v)) } });
      }
      setName("");
      setValuesText("");
      setExistingId(null);
      api.adminListAttributes().then(setExisting);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="q-card">
      <div className="q-card-body">
        <div className="opts" style={{ marginBottom: 10 }}>
            <button type="button" className={"opt-btn" + (mode === "existing" ? " sel" : "")} onClick={() => setMode("existing")}>
              העתק שאלה קיימת
            </button>
            <button type="button" className={"opt-btn" + (mode === "new" ? " sel" : "")} onClick={() => setMode("new")}>
              שאלה חדשה
            </button>
        </div>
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
            <select value={inputType} onChange={(e) => setInputType(e.target.value)}>
              {Object.entries(QUESTION_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
        </div>
        {(hasAnswers) && (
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
        </div>
      </div>
    </div>
  );
}

// Add one question to many items at once. Every ticked item gets its own independent copy.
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
        <span>הוספת שאלה לכמה פריטים בבת אחת</span>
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
        <NewQuestionForm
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
  const [loaded, setLoaded] = useState(false); // the first load can take a while when the server wakes up
  const [categories, setCategories] = useState([]);
  const [universal, setUniversal] = useState([]);
  const [texts, setTexts] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [questions, setQuestions] = useState(null); // the selected item's
  const [search, setSearch] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [tab, setTab] = useState("items"); // the top menu
  const wanted = useRef(null); // the item whose questions are being loaded; a late answer for another one is dropped

  const reload = () => Promise.all([api.adminListItems(), api.adminCategories()]).then(([its, cats]) => { setItems(its); setCategories(cats); setLoaded(true); });
  const loadUniversal = () => api.adminGetUniversalAttributes().then(setUniversal);
  useEffect(() => {
    reload();
    loadUniversal();
    api.getUiTexts().then(setTexts);
  }, []);

  const loadQuestions = (id) => api.adminGetItemAttributes(id).then((qs) => { if (wanted.current === id) setQuestions(qs); });
  function select(id) {
    wanted.current = id;
    setSelectedId(id);
    setQuestions(null);
    setBulkOpen(false);
    if (id) loadQuestions(id);
  }
  function goTo(id) { setTab(id); setBulkOpen(false); }

  const item = items.find((it) => it.id === selectedId);
  const visibleItems = items.filter((it) => !it.is_hidden);
  const hiddenItems = items.filter((it) => it.is_hidden);

  return (
    <div className="adm">
      <nav className="adm-tabs">
        {TABS.map((t) => <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => goTo(t.id)}>{t.label}</button>)}
      </nav>

      {tab === "items" && (
        <div className="adm-wrap">
          {/* reports waiting for the admin ("אחר" items / answers); each panel shows only when it has rows */}
          <div className="adm-full">
            <OtherItemsPanel onCatalogChanged={reload} />
            <OtherAnswersPanel />
          </div>
          <aside className="adm-side">
            <div className="adm-side-head"><b>פריטים</b><span className="muted">{visibleItems.length} פריטים</span></div>
            <button className="btn btn-sm" onClick={() => goTo("categories")} disabled={!categories.length}>שינוי הסדר</button>
            <input type="text" placeholder="חיפוש פריט..." value={search} onChange={(e) => setSearch(e.target.value)} />
            {!loaded
              ? <div className="loading"><span className="spinner" /> טוען פריטים...</div>
              : <ItemList categories={categories} items={items} selectedId={selectedId} search={search} onSelect={select} reload={reload} onHidden={(it) => { if (it.id === selectedId) select(null); reload(); }} />}
            <button className="admin-add-btn" onClick={() => addCategory(reload)}>+ קטגוריה חדשה</button>
            <button className="admin-add-btn" onClick={() => { select(null); setBulkOpen(true); }}>הוספת שאלה לכמה פריטים</button>
            {hiddenItems.length > 0 && (
              <details>
                <summary className="muted" style={{ cursor: "pointer" }}>פריטים מוסתרים ({hiddenItems.length})</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                  {hiddenItems.map((it) => (
                    <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <span>{it.name} <span className="muted">({it.sub_name})</span></span>
                      <button className="btn btn-sm btn-soft" onClick={() => api.adminSetItemHidden(it.id, false).then(reload)}>החזרה</button>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </aside>

          <main className="adm-main">
            {bulkOpen && <BulkAddPanel items={visibleItems} onClose={() => setBulkOpen(false)} />}
            {!bulkOpen && !item && <div className="admin-panel"><div className="admin-empty">בחרו פריט מהרשימה בצד כדי לערוך אותו.</div></div>}
            {!bulkOpen && item && (
              <>
                <ItemPage
                  item={item} items={visibleItems} categories={categories} questions={questions} texts={texts || {}}
                  onChange={(next) => setItems((prev) => prev.map((it) => (it.id === next.id ? next : it)))}
                  onQuestions={() => loadQuestions(item.id)} reload={reload} onSelect={select}
                />
                <FormPreview path={`/preview/${item.id}`} changes={[item, questions]} title={`כך המדווח רואה את הטופס אחרי שבחר ${item.name}.`} />
              </>
            )}
          </main>
        </div>
      )}

      {tab !== "items" && (
        <div className="adm-single">
          {tab === "categories" && <CategoriesTab categories={categories} setCategories={setCategories} items={items} setItems={setItems} reload={reload} />}

          {tab === "universal" && (
            <>
              <div className="admin-panel">
                <div className="admin-section">
                  <QuestionList
                    title="שאלות כלליות (נשאלות בכל דיווח)" questions={universal} items={visibleItems} onReload={loadUniversal}
                    addQuestion={async (name) => (await api.adminCreateAttribute({ name, input_type: "single", universal: true })).id}
                  />
                </div>
              </div>
              <FormPreview path="/preview" step="where" changes={[universal]} title="כך השאלות האלה נראות בטופס." />
            </>
          )}

          {tab === "contacts" && (
            <>
              <ContactFieldsTab />
              <FormPreview path="/preview" step="contact" title="כך השדות האלה נראים בטופס. אחרי שינוי לוחצים על &quot;רענון&quot;." />
            </>
          )}

          {tab === "texts" && (
            <>
              <TextsTab texts={texts} setTexts={setTexts} />
              <FormPreview path="/preview" changes={[texts]} title="בוחרים פריט כדי לראות את הנוסחים במקומם. אחרי שינוי סדר לוחצים על &quot;רענון&quot;." />
            </>
          )}

          {tab === "reports" && <ReportsPanel />}
          {tab === "settings" && <SettingsTab items={items} />}
        </div>
      )}
      <DialogHost />
    </div>
  );
}
