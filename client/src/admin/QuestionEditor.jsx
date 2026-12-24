// The questions of an item, or the general questions: rows that open, with everything about a
// question inside, including its sub-questions (which are questions too, to any depth).
import { useEffect, useState } from "react";
import { api } from "../api";
import { describeConditions } from "../conditions";
import { ask, askFor, tell } from "../dialog";
import { Check, Chevron, InlineEdit, ItemSelect, PlusButton, SavedField, TrashButton, usePointerSort } from "./ui";

export const QUESTION_TYPES = {
  single: "בחירה אחת", select: "רשימה נפתחת", multi: "בחירה מרובה", text: "טקסט חופשי", number: "מספר",
  date: "תאריך", city: "עיר", busline: "מספר קו אוטובוס (עם הצעות לפי החברה)",
};
// what the admin calls the type; stored as a basic type and a mark (see storedType on the server)
export const typeOf = (a) => (a.is_city ? "city" : a.is_busline ? "busline" : a.is_dropdown ? "select" : a.input_type);
const isChoice = (a) => a.input_type === "single" || a.input_type === "multi";
const OTHER_VALUE_MSG = 'אין צורך להוסיף "אחר" כתשובה. כדי לאפשר למדווח לבחור "אחר" ולפרט, מסמנים בשאלה את "לאפשר אחר".';
export const startsWithOther = (v) => v.trim().startsWith("אחר");
const isYesNoList = (values) => values.length === 2 && values.some((v) => v.value === "כן") && values.some((v) => v.value === "לא");
// 📌 cycles an answer's fixed place in a sorted list: none -> last -> first -> none
const NEXT_PIN = { "": "end", end: "start", start: null };

// answers typed by the admin: separated by commas or new lines, blanks dropped. A value wrapped in
// quotes ("..." / ״...״ / “...”) stays one value even if it has commas in it. A quote inside a word
// (צה"ל) is just part of the word.
const QUOTES = ['"', "״", "“", "”"];
export function parseValuesInput(text) {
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


// where a question belongs decides how its settings are saved
function saverOf(attr, itemId) {
  if (attr.parent_value_id) return (patch) => api.adminSetFollowupSettings(attr.id, patch);
  const calls = itemId
    ? { required: (v) => api.adminSetItemAttrRequired(itemId, attr.id, v), allow_other: (v) => api.adminSetItemAttrAllowOther(itemId, attr.id, v), weight: (v) => api.adminSetItemAttrWeight(itemId, attr.id, v) }
    : { required: (v) => api.adminSetUniversalRequired(attr.id, v), allow_other: (v) => api.adminSetUniversalAllowOther(attr.id, v), weight: (v) => api.adminSetUniversalWeight(attr.id, v) };
  return (patch) => Promise.all(Object.entries(patch).map(([k, v]) => calls[k](v)));
}

// A list of questions with its heading. itemId: an item's questions; without it, the general ones.
// parent: the question these are the sub-questions of.
export function QuestionList({ title, questions, itemId, parent, items, onReload, addQuestion, openId }) {
  const [rows, setRows] = useState(questions);
  const [newId, setNewId] = useState(null); // a question just added starts open
  useEffect(() => setRows(questions), [questions]);
  const group = parent ? "subs-" + parent.id : "questions";
  const { shown, startDrag, dragId } = usePointerSort(rows, group, async (next) => {
    setRows(next);
    const ids = next.map((a) => a.id);
    try {
      await (parent ? api.adminReorderFollowups(ids) : itemId ? api.adminReorderQuestions(itemId, ids) : api.adminReorderUniversal(ids));
    } catch { tell("שמירת הסדר נכשלה, נסו שוב."); }
    onReload();
  });

  async function add() {
    const r = await askFor("שאלה חדשה", { placeholder: "השאלה למדווח" });
    if (!r) return;
    setNewId(await addQuestion(r.text));
    onReload();
  }
  return (
    <div>
      <div className="q-list-head">
        <span>{title}</span>
        {addQuestion && <button type="button" className="btn btn-sm btn-soft" onClick={add}>+ שאלה חדשה</button>}
      </div>
      {!shown.length && <p className="muted" style={{ margin: 0 }}>אין עדיין שאלות.</p>}
      {shown.map((a) => (
        <QuestionCard
          key={a.id} attr={a} itemId={itemId} parent={parent} items={items} siblings={questions} onReload={onReload}
          startOpen={a.id === newId || a.id === openId}
          dragging={dragId === a.id}
          sortProps={{ "data-sort-group": group, "data-sort-id": a.id }}
          dragHandle={<span className="drag-handle" title="לשינוי הסדר גוררים" onPointerDown={(e) => startDrag(e, a)}>⠿</span>}
        />
      ))}
    </div>
  );
}

function QuestionCard({ attr, itemId, parent, items, siblings, onReload, startOpen, dragging, sortProps, dragHandle }) {
  const [open, setOpen] = useState(!!startOpen);
  const [naming, setNaming] = useState(false);
  useEffect(() => { if (startOpen) setOpen(true); }, [startOpen]);
  const save = saverOf(attr, itemId);

  async function change(send) {
    try { await send; } catch { tell("השמירה נכשלה, נסו שוב."); }
    onReload();
  }
  async function remove() {
    const hasSubs = attr.values.some((v) => v.followups?.length);
    if (!(await ask(`האם אתה בטוח שברצונך למחוק את השאלה "${attr.name}"?`, {
      note: [hasSubs && "גם תתי השאלות שלה יימחקו.", !itemId && !parent && "גם התשובות שניתנו לה בדיווחים קיימים יימחקו."].filter(Boolean).join(" "),
    }))) return;
    change(itemId && !parent ? api.adminRemoveItemAttribute(itemId, attr.id) : api.adminDeleteAttribute(attr.id));
  }

  const type = typeOf(attr);
  const setType = (t, max) => change(api.adminSetAttributeType(attr.id, t, max));
  const parentValue = parent?.values.find((v) => v.id === attr.parent_value_id);
  return (
    <div className={"q-box" + (dragging ? " dragging" : "")} {...sortProps}>
      <div className="q-head">
        {dragHandle}
        {naming ? (
          <span className="q-toggle"><InlineEdit initial={attr.name} width={260} className="strong" onCancel={() => setNaming(false)} onSave={async (t) => { await change(api.adminRenameAttribute(attr.id, t)); setNaming(false); }} /></span>
        ) : (
          <div className="q-toggle" role="button" tabIndex={0} aria-expanded={open} onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setOpen(!open); } }}>
            <button type="button" className="q-name" title="לחיצה לשינוי השם" onClick={(e) => { e.stopPropagation(); setNaming(true); }}>{attr.name}</button>
            {parentValue && <span className="when-chip">כשבוחרים: {parentValue.value}</span>}
            <span style={{ flex: 1 }} />
            <Chevron open={open} />
          </div>
        )}
        <TrashButton label="מחיקת השאלה" onClick={remove} />
      </div>
      {open && (
        <div className="q-body">
          {parent && (
            <div className="fld">
              <label>מוצגת כשבוחרים בתשובה</label>
              <select value={attr.parent_value_id} style={{ maxWidth: 320 }} onChange={(e) => change(save({ parent_value_id: Number(e.target.value) }))}>
                {parent.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
              </select>
            </div>
          )}
          <div className="fld-row">
            <div className="fld" style={{ flex: "1 1 240px" }}>
              <label>השאלה למדווח</label>
              <SavedField value={attr.name} aria-label="השאלה למדווח" onSave={(t) => change(api.adminRenameAttribute(attr.id, t))} />
            </div>
            <div className="fld">
              <label>סוג השאלה</label>
              <select value={type} aria-label="סוג השאלה" onChange={(e) => setType(e.target.value, e.target.value === "city" ? 1 : Math.max(2, attr.max_select || 2))}>
                {Object.entries(QUESTION_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </div>
            {type === "multi" && (
              <div className="fld num"><label>עד כמה תשובות</label><SavedField type="number" min={2} value={attr.max_select} onSave={(n) => setType("multi", Math.max(2, n))} /></div>
            )}
            {type === "city" && (
              <div className="fld num"><label>עד כמה ערים</label><select value={attr.max_select} onChange={(e) => setType("city", Number(e.target.value))}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></div>
            )}
            <div className="fld num"><label>משקל בהתאמה</label><SavedField type="number" min={0} value={attr.weight} onSave={(n) => change(save({ weight: Math.max(0, n) }))} /></div>
          </div>
          <div className="check-row">
            <Check checked={attr.required} onChange={(on) => change(save({ required: on }))}>שאלת חובה</Check>
            {isChoice(attr) && !isYesNoList(attr.values) && (
              <>
                <Check checked={attr.allow_other !== false} onChange={(on) => change(save({ allow_other: on }))}>לאפשר "אחר"</Check>
                <Check checked={attr.sort_alpha} onChange={(on) => change(api.adminSetSorting(attr.id, { sort_alpha: on }))}>מיון התשובות לפי א-ב</Check>
              </>
            )}
            <HintCheck attr={attr} change={change} />
          </div>
          {type === "busline" && (
            <div className="fld" style={{ maxWidth: 420 }}>
              <label>חברת האוטובוס נבחרת בשאלה</label>
              <select value={attr.line_of || ""} onChange={(e) => change(api.adminSetQuestionDetails(attr.id, { line_of: Number(e.target.value) || null }))}>
                <option value="">בלי הצעות</option>
                {siblings.filter((q) => q.id !== attr.id && isChoice(q)).map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
              </select>
            </div>
          )}
          {type === "city" && attr.values.length > 0 && <div className="lbl">מקומות נוספים ברשימת הערים</div>}
          {(isChoice(attr) || (type === "city" && attr.values.length > 0)) && <Answers attr={attr} items={items} change={change} city={type === "city"} />}
          {isChoice(attr) && <SubQuestions attr={attr} itemId={itemId} items={items} onReload={onReload} />}
          {!parent && (!itemId || attr.conditions) && (
            <ConditionsEditor
              attr={attr} candidates={siblings} compact={!!itemId}
              onSave={async (conditions) => { await (itemId ? api.adminSetItemConditions(itemId, attr.id, conditions) : api.adminSetUniversalConditions(attr.id, conditions)); onReload(); }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function HintCheck({ attr, change }) {
  const [on, setOn] = useState(!!attr.hint);
  useEffect(() => setOn(!!attr.hint), [attr.hint]);
  return (
    <>
      <Check checked={on} onChange={(v) => { setOn(v); if (!v && attr.hint) change(api.adminSetQuestionDetails(attr.id, { hint: "" })); }}>הסבר קטן מתחת לשאלה</Check>
      {on && <SavedField value={attr.hint || ""} autoFocus={!attr.hint} style={{ flex: "1 1 100%", maxWidth: 480 }} placeholder="ההסבר שיופיע למדווח מתחת לשאלה" aria-label="הסבר קטן מתחת לשאלה" onSave={(hint) => change(api.adminSetQuestionDetails(attr.id, { hint }))} />}
    </>
  );
}

const subQuestionsOf = (attr) => attr.values
  .flatMap((v) => (v.followups || []).map((f) => ({ ...f, parent_value_id: v.id })))
  .sort((a, b) => a.followup_order - b.followup_order || a.id - b.id);

function SubQuestions({ attr, ...rest }) {
  const subs = subQuestionsOf(attr);
  if (!subs.length) return null;
  return <div className="sub-questions"><QuestionList title="תת שאלות" questions={subs} parent={attr} {...rest} /></div>;
}

// The possible answers, as chips: drag to reorder, ✎ rewords, ? adds a sub-question, × removes
function Answers({ attr, items, change, city }) {
  const [values, setValues] = useState(attr.values);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [marked, setMarked] = useState(null); // a Set while choosing several answers to delete
  useEffect(() => setValues(attr.values), [attr.values]);
  // when sorting א-ב only pinned answers can be dragged (their order among themselves)
  const canDrag = (v) => !marked && (!attr.sort_alpha || !!v.pin);
  const { shown, startDrag, dragId } = usePointerSort(values, "values-" + attr.id, (next) => {
    setValues(next);
    change(api.adminReorderValues(attr.id, next.map((v) => v.id)));
  }, canDrag);
  const detail = attr.values.find((v) => v.id === detailId);

  async function add(text) {
    const parts = parseValuesInput(text);
    if (parts.some(startsWithOther)) { await tell(OTHER_VALUE_MSG); return false; }
    await change((async () => { for (const p of parts) await api.adminAddValue(attr.id, p); })());
    setAdding(false);
  }
  async function reword(v, text) {
    if (startsWithOther(text)) { await tell(OTHER_VALUE_MSG); return false; }
    try { await api.adminRenameValue(v.id, text); }
    catch (e) { await tell(/כבר קיימת/.test(e.message) ? "תשובה בשם הזה כבר קיימת ברשימה." : "השמירה נכשלה, נסו שוב."); return false; }
    setEditing(null);
    await change();
  }
  async function remove(v) {
    if (await ask(`האם אתה בטוח שברצונך למחוק את התשובה "${v.value}"?`, { note: v.followups?.length ? "גם תתי השאלות שלה יימחקו." : "" })) change(api.adminDeleteValue(v.id));
  }
  async function removeMarked() {
    if (!(await ask(`האם אתה בטוח שברצונך למחוק ${marked.size} תשובות?`))) return;
    await change(api.adminDeleteValues([...marked]));
    setMarked(null);
  }
  async function addSub(v) {
    const r = await askFor(`תת שאלה כשבוחרים "${v.value}"`, {
      placeholder: "השאלה למדווח", choiceLabel: "סוג",
      choices: [{ id: "text", name: "טקסט חופשי" }, { id: "single", name: "בחירה אחת" }, { id: "multi", name: "בחירה מרובה" }, { id: "letters", name: "אותיות או שם (תיבה לכל אות)" }],
    });
    if (!r) return;
    change(r.choice === "letters" ? api.adminSetValueDetail(v.id, "letters_or_text", r.text) : api.adminAddFollowup(v.id, { name: r.text, input_type: r.choice }));
  }
  const toggle = (id) => setMarked((old) => { const n = new Set(old); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="fld">
      <div className="answers-head">{city ? "מקומות" : "תשובות אפשריות"}<PlusButton label="הוספת תשובות" onClick={() => setAdding(true)} /></div>
      {adding && (
        <div>
          <InlineEdit width={260} placeholder="תשובה חדשה" onCancel={() => setAdding(false)} onSave={add} />
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>אפשר כמה ביחד, מופרדות בפסיק. תשובה שיש בה פסיק: בתוך "מרכאות".</div>
        </div>
      )}
      {attr.sort_alpha && !city && (
        <div className="sort-row">
          {attr.allow_other !== false && (
            <label className="sort-other">
              המקום של "אחר":
              <select value={attr.other_position || "end"} onChange={(e) => change(api.adminSetSorting(attr.id, { other_position: e.target.value }))}>
                <option value="end">בסוף</option><option value="start">בהתחלה</option><option value="sorted">לפי א-ב</option>
              </select>
            </label>
          )}
          <span className="muted" style={{ fontSize: 13 }}>התשובות מסודרות לפי א-ב. 📌 קובע תשובה בסוף או בהתחלה.</span>
        </div>
      )}
      <div className="answers">
        {shown.map((v) => editing === v.id ? (
          <InlineEdit key={v.id} initial={v.value} onCancel={() => setEditing(null)} onSave={(t) => reword(v, t)} />
        ) : (
          <span
            key={v.id} data-sort-group={"values-" + attr.id} data-sort-id={v.id}
            className={"achip" + (canDrag(v) ? " drag" : "") + (dragId === v.id ? " dragging" : "") + (marked?.has(v.id) ? " marked" : "")}
            onPointerDown={(e) => canDrag(v) && startDrag(e, v)} onClick={() => marked && toggle(v.id)}
          >
            <span className="atext">{v.value}</span>
            {v.pin && attr.sort_alpha && <span className="detail-badge">{v.pin === "start" ? "ראשונה" : "אחרונה"}</span>}
            {v.detail_kind && <button type="button" className="detail-badge" title={"פותח שדה: " + (v.detail_prompt || "")} onClick={() => setDetailId(v.id)}>פירוט</button>}
            {!marked && (
              <>
                {attr.sort_alpha && <button type="button" className="aic" title="מקום קבוע: בסוף, בהתחלה או לפי א-ב" onClick={() => change(api.adminSetValuePin(v.id, NEXT_PIN[v.pin || ""]))}>📌</button>}
                <button type="button" className="aic" title="עריכה" aria-label={`עריכת ${v.value}`} onClick={() => setEditing(v.id)}>✎</button>
                {!city && <button type="button" className={"aic" + (v.followups?.length ? " has" : "")} title={"הוספת תת שאלה לתשובה הזו" + (v.followups?.length ? ` (יש ${v.followups.length})` : "")} aria-label={`הוספת תת שאלה ל${v.value}`} onClick={() => addSub(v)}>?</button>}
                <button type="button" className="aic x" title="מחיקה" aria-label={`מחיקת ${v.value}`} onClick={() => remove(v)}>×</button>
              </>
            )}
          </span>
        ))}
        {!attr.values.length && <span className="muted">אין עדיין תשובות</span>}
      </div>
      {detail && (
        <DetailSettings
          key={detail.id} v={detail} onClose={() => setDetailId(null)}
          onSave={async (kind, prompt, required) => { await change(api.adminSetValueDetail(detail.id, kind, prompt, required)); setDetailId(null); }}
        />
      )}
      {!city && (
        <div className="answers-foot">
          {marked ? (
            <>
              <span className="muted">לוחצים על התשובות שרוצים למחוק.</span>
              <button type="button" className="btn btn-sm btn-pr" disabled={!marked.size} onClick={removeMarked}>מחיקה ({marked.size})</button>
              <button type="button" className="btn btn-sm" onClick={() => setMarked(null)}>ביטול</button>
            </>
          ) : (
            <>
              <CopyAnswers attr={attr} items={items} change={change} />
              {attr.values.length > 3 && <button type="button" className="link-btn" onClick={() => setMarked(new Set())}>מחיקת כמה תשובות</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// every choice question of an item, sub-questions included: [question, how to call it]
const choiceQuestions = (list, before = "") => list.flatMap((q) => [
  ...(isChoice(q) && q.values.length ? [[q, before + q.name]] : []),
  ...choiceQuestions(subQuestionsOf(q), before + q.name + " › "),
]);

// Copies another question's answers into this one: pick an item, one of its questions, look and copy
function CopyAnswers({ attr, items, change }) {
  const [open, setOpen] = useState(false);
  const [itemId, setItemId] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [fromId, setFromId] = useState(null);
  useEffect(() => {
    setFromId(null);
    setQuestions([]);
    if (itemId) api.adminGetItemAttributes(itemId).then((qs) => setQuestions(choiceQuestions(qs).filter(([q]) => q.id !== attr.id)));
  }, [itemId]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setOpen(false); setItemId(null); };
  if (!open) return <button type="button" className="link-btn" onClick={() => setOpen(true)}>העתקת תשובות משאלה אחרת</button>;
  const from = questions.find(([q]) => q.id === fromId)?.[0];
  return (
    <div className="band">
      <div className="fld" style={{ flex: "1 1 200px" }}><label>מאיזה פריט</label><ItemSelect items={items} value={itemId} onChange={setItemId} /></div>
      {itemId && (
        <div className="fld" style={{ flex: "1 1 200px" }}>
          <label>מאיזו שאלה</label>
          <select value={fromId || ""} onChange={(e) => setFromId(Number(e.target.value) || null)}>
            <option value="">{questions.length ? "בחירת שאלה…" : "אין לפריט הזה שאלות עם תשובות"}</option>
            {questions.map(([q, name]) => <option key={q.id} value={q.id}>{name} ({q.values.length})</option>)}
          </select>
        </div>
      )}
      {from && <div className="muted" style={{ flex: "1 1 100%" }}>{from.values.map((v) => v.value).join(" · ")}</div>}
      <button type="button" className="btn btn-soft" disabled={!from} onClick={async () => { await change(api.adminCopyValues(attr.id, from.id)); close(); }}>העתקת התשובות</button>
      <button type="button" className="btn" onClick={close}>ביטול</button>
    </div>
  );
}

// Copies whole questions from another item, with everything in them
export function CopyQuestions({ item, items, onDone }) {
  const [fromId, setFromId] = useState(null);
  const [questions, setQuestions] = useState(null);
  const [picked, setPicked] = useState(new Set());
  useEffect(() => { setFromId(null); }, [item.id]);
  useEffect(() => {
    setQuestions(null);
    setPicked(new Set());
    if (fromId) api.adminGetItemAttributes(fromId).then(setQuestions);
  }, [fromId]);
  async function copy() {
    try { await api.adminCopyQuestions(item.id, fromId, [...picked]); } catch { return tell("ההעתקה נכשלה, נסו שוב."); }
    setFromId(null);
    onDone();
  }
  return (
    <div className="band">
      <div className="fld" style={{ flex: "1 1 260px" }}>
        <label>העתקת שאלות מפריט אחר</label>
        <ItemSelect items={items.filter((it) => it.id !== item.id)} value={fromId} onChange={setFromId} />
      </div>
      {questions && !questions.length && <div className="muted" style={{ flex: "1 1 100%" }}>לפריט הזה אין שאלות.</div>}
      {questions?.length > 0 && (
        <div className="check-row" style={{ flex: "1 1 100%" }}>
          {questions.map((q) => <Check key={q.id} checked={picked.has(q.id)} onChange={(on) => setPicked((p) => { const n = new Set(p); on ? n.add(q.id) : n.delete(q.id); return n; })}>{q.name}</Check>)}
        </div>
      )}
      <button type="button" className="btn btn-soft" disabled={!picked.size} onClick={copy}>העתקה</button>
    </div>
  );
}
