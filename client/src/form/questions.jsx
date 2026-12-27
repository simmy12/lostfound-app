// The report form's questions: every type of field, follow-up questions, and what is still missing
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { pickedIn, shownOf } from "../conditions";
import { gematria, hebrewLabel, hebrewParts } from "../hebrewDate";

// where the automatic "אחר" goes: last, unless the question sorts its answers א-ב and the admin
// put "אחר" first or inside the sorting (before the first answer that sorts after it)
const hebrewCollator = new Intl.Collator("he", { numeric: true, sensitivity: "base" });
function otherIndex(attr, list) {
  const pos = attr.sort_alpha ? attr.other_position : "end";
  if (pos === "start") return 0;
  if (pos !== "sorted") return list.length;
  const i = list.findIndex((v) => v.pin === "end" || (v.pin !== "start" && hebrewCollator.compare(v.value, "אחר") > 0));
  return i < 0 ? list.length : i;
}

export const Star = () => <span className="req">{"\u00a0*"}</span>;

const VALUE_SEARCH_MIN = 12; // from this many answer options, offer a search box above them

// true once the reporter pressed "המשך" on a step that still has missing fields — from then on
// every unfilled "אחר" text box and unanswered required question on that step gets a red frame
export const ShowErrors = createContext(false);

// the question type drives the answer widget: single/multi are choice lists (multi allows up to
// max_select picks), text/number are typed in — whatever values a text question may still carry
const isChoice = (attr) => (attr.input_type === "single" || attr.input_type === "multi") && attr.values?.length > 0;
const maxPicks = (attr) => (attr.input_type === "multi" ? attr.max_select || 2 : 1);

// the small grey lines under a question: the admin's explanation, and how many answers may be picked
function AttrHint({ attr }) {
  return (
    <>
      {attr.hint && <div className="fhint">{attr.hint}</div>}
      {isChoice(attr) && maxPicks(attr) > 1 && <div className="fhint">אפשר לסמן עד {maxPicks(attr)}</div>}
    </>
  );
}

// a plain yes/no gate (exactly "כן" and "לא") stays a strict single choice — picking both at
// once wouldn't mean anything, whatever the question type says.
function isYesNo(attr) {
  const vals = attr.values?.map((v) => v.value) || [];
  return vals.length === 2 && vals.includes("כן") && vals.includes("לא");
}

// Follow-up for an answer the admin marked "מבקש פירוט" (detail_kind). 'text' is a plain field;
// 'letters_or_text' first asks "letters or a name?" — letters gives one box per letter (up to 5) so it's clear exactly
// which letters were written, no gives a plain field. The detail object lives in value.details[valueId].
const MAX_LETTERS = 5;

function DetailField({ v, detail, onChange }) {
  const d = detail || {};
  const missing = useContext(ShowErrors) && v.detail_required !== false && !detailText(d);
  const err = missing ? "input-err" : undefined;
  if (v.detail_kind === "letters_or_text") {
    const letters = d.letters?.length ? d.letters : ["", "", ""];
    const setLetter = (i, ch) => onChange({ ...d, mode: "letters", letters: letters.map((x, j) => (j === i ? ch.slice(-1) : x)) });
    return (
      <div className="detail-box">
        <div className="q-label" style={{ marginBottom: 6 }}>{v.detail_prompt || "לפרט"} אותיות או שם?</div>
        <div className="opts choice" style={{ marginBottom: 8 }}>
          <button type="button" className={"opt-btn" + (d.mode === "letters" ? " sel" : "") + (missing && !d.mode ? " q-err" : "")} onClick={() => onChange({ ...d, mode: "letters", letters })}>רק אותיות</button>
          <button type="button" className={"opt-btn" + (d.mode === "text" ? " sel" : "")} onClick={() => onChange({ ...d, mode: "text" })}>שם</button>
        </div>
        {d.mode === "letters" && (
          <>
            <div className="letter-boxes">
              {letters.map((ch, i) => (
                <input
                  key={i}
                  type="text"
                  className={"letter-box" + (missing ? " input-err" : "")}
                  maxLength={2}
                  value={ch}
                  aria-label={`אות ${i + 1}`}
                  onChange={(e) => {
                    setLetter(i, e.target.value);
                    if (e.target.value) e.target.nextElementSibling?.focus();
                  }}
                />
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              {letters.length < MAX_LETTERS && <button type="button" className="btn btn-sm" onClick={() => onChange({ ...d, mode: "letters", letters: [...letters, ""] })}>+ אות</button>}
              {letters.length > 1 && <button type="button" className="btn btn-sm" onClick={() => onChange({ ...d, mode: "letters", letters: letters.slice(0, -1) })}>− אות</button>}
            </div>
            <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>אות אחת בכל תיבה, לפי הסדר (עד 5 אותיות).</p>
          </>
        )}
        {d.mode === "text" && (
          <input type="text" className={err} placeholder="מה השם שכתוב?" value={d.text || ""} onChange={(e) => onChange({ ...d, mode: "text", text: e.target.value })} />
        )}
      </div>
    );
  }
  return (
    <div className="detail-box">
      <div className="q-label" style={{ marginBottom: 6 }}>{v.detail_prompt || `לפרט (${v.value})`}</div>
      <input type="text" className={err} placeholder="לפרט..." value={d.text || ""} onChange={(e) => onChange({ ...d, mode: "text", text: e.target.value })} />
      {missing && <div className="q-err-msg">שדה חובה</div>}
    </div>
  );
}

// a picked answer whose required description field is still empty, in any of these questions
function detailsMissing(attrs, answers) {
  return attrs.some((attr) => {
    const a = answers[attr.id];
    if (!a) return false;
    const ids = a.value_ids || (a.value_id != null ? [a.value_id] : []);
    return (attr.values || []).some((v) => ids.includes(v.id) && v.detail_kind && v.detail_required !== false && !detailText(a.details?.[v.id]));
  });
}

// the text saved with an answer's follow-up ("" when nothing was filled in)
function detailText(d) {
  if (!d) return "";
  if (d.mode === "letters") {
    const letters = (d.letters || []).map((x) => x.trim()).filter(Boolean);
    return letters.length ? "אותיות: " + letters.join(" ") : "";
  }
  return (d.text || "").trim();
}

// ---- date questions: a month calendar, Gregorian or Hebrew, for an exact day or a range ----
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dateOf = (iso) => new Date(iso + "T12:00:00");
const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const addMonths = (iso, n) => { const d = dateOf(iso); d.setMonth(d.getMonth() + n); return isoOf(d); };
const todayIso = () => isoOf(new Date());
const WEEKDAYS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
const MAX_RANGE_MONTHS = 3;

// the days of the month containing `cursor` — a Gregorian month, or the Hebrew month around it
function monthDays(cursor, hebrew) {
  if (!hebrew) {
    const d = dateOf(cursor);
    const first = new Date(d.getFullYear(), d.getMonth(), 1, 12);
    const days = [];
    for (let x = new Date(first); x.getMonth() === first.getMonth(); x.setDate(x.getDate() + 1)) days.push(isoOf(x));
    return { title: first.toLocaleDateString("he-IL", { month: "long", year: "numeric" }), days };
  }
  let start = cursor;
  while (hebrewParts(start).day !== 1) start = addDays(start, -1);
  const { month, year } = hebrewParts(start);
  const days = [];
  for (let x = start; hebrewParts(x).month === month; x = addDays(x, 1)) days.push(x);
  return { title: `${month} ${gematria(year)}`, days };
}

// A month grid (Gregorian or Hebrew month) to pick one day; later days than today are disabled.
function Calendar({ hebrew, selected, onPick }) {
  const [cursor, setCursor] = useState(selected || todayIso());
  const { title, days } = monthDays(cursor, hebrew);
  const max = todayIso();
  const lead = dateOf(days[0]).getDay(); // weeks start on Sunday
  return (
    <div className="cal">
      <div className="cal-head">
        <button type="button" className="cal-nav" title="החודש הקודם" onClick={() => setCursor(addDays(days[0], -1))}>▶</button>
        <b>{title}</b>
        <button type="button" className="cal-nav" title="החודש הבא" disabled={days[days.length - 1] >= max} onClick={() => setCursor(addDays(days[days.length - 1], 1))}>◀</button>
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((w) => <div key={w} className="cal-wd">{w === "ש" ? "שבת" : w + "׳"}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={"b" + i} />)}
        {days.map((iso) => (
          <button
            type="button"
            key={iso}
            disabled={iso > max}
            className={"cal-day" + (iso === selected ? " sel" : "") + (iso === max ? " today" : "")}
            onClick={() => onPick(iso)}
          >
            {hebrew ? gematria(hebrewParts(iso).day) : dateOf(iso).getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

// One date box that opens a calendar popup with לועזי / עברי tabs (like Nedarim Plus). Shows the
// picked day in both calendars.
function DateInput({ label, value, onChange, invalid }) {
  const [open, setOpen] = useState(false);
  const [hebrew, setHebrew] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div className="date-input" ref={boxRef}>
      <label>{label}</label>
      <button type="button" className={"date-box" + (invalid ? " input-err" : "")} onClick={() => setOpen(!open)}>
        {value ? (
          <>
            <span>{dateOf(value).toLocaleDateString("he-IL")}</span>
            <span className="muted" style={{ fontSize: 12 }}>{hebrewLabel(value)}</span>
          </>
        ) : (
          <span className="muted">לחצו לבחירת תאריך 📅</span>
        )}
      </button>
      {open && (
        <div className="date-pop">
          <div className="date-tabs">
            <button type="button" className={!hebrew ? "act" : ""} onClick={() => setHebrew(false)}>לועזי</button>
            <button type="button" className={hebrew ? "act" : ""} onClick={() => setHebrew(true)}>עברי</button>
          </div>
          <Calendar key={hebrew ? "h" : "g"} hebrew={hebrew} selected={value} onPick={(iso) => { onChange(iso); setOpen(false); }} />
        </div>
      )}
    </div>
  );
}

// Like Nedarim Plus: "exact date known" (one date box) or "a range of up to 3 months" (from / to
// boxes). Saved as one ISO day ("2026-10-30") or a range ("2026-08-01..2026-10-15") — the same in
// both calendars, so matching compares days (overlapping ranges match). A half-filled or invalid
// range saves nothing, so a required date question stays unanswered.
function DateField({ value, onChange }) {
  const showErrors = useContext(ShowErrors);
  const [mode, setMode] = useState(value?.date_mode || null); // "exact" | "range"
  const raw = value?.free_text || "";
  const [from, setFrom] = useState(raw.includes("..") ? raw.split("..")[0] : null);
  const [to, setTo] = useState(raw.includes("..") ? raw.split("..")[1] : null);
  const save = (text, m = mode) => onChange(text, "gregorian", m);

  const rangeError =
    from && to && to < from ? "תאריך הסיום לפני תאריך ההתחלה." :
    from && to && to > addMonths(from, MAX_RANGE_MONTHS) ? "הטווח ארוך משלושה חודשים — נא לצמצם." : null;

  function setRange(a, b) {
    setFrom(a);
    setTo(b);
    const bad = !a || !b || b < a || b > addMonths(a, MAX_RANGE_MONTHS);
    save(bad ? "" : a === b ? a : `${a}..${b}`, "range");
  }

  function choose(m) {
    setMode(m);
    setFrom(null);
    setTo(null);
    save("", m);
  }

  return (
    <div>
      <label className="radio-line">
        <input type="radio" checked={mode === "exact"} onChange={() => choose("exact")} />
        ידוע תאריך מדויק
      </label>
      {mode === "exact" && (
        <div className="date-fields">
          <DateInput label="התאריך" value={raw && !raw.includes("..") ? raw : null} onChange={(iso) => save(iso, "exact")} invalid={showErrors && !raw} />
        </div>
      )}
      <label className="radio-line">
        <input type="radio" checked={mode === "range"} onChange={() => choose("range")} />
        לא ידוע תאריך מדויק ורצוני לציין טווח משוער שלא יעלה על שלושה חודשים (נא לצמצם ככל הניתן)
      </label>
      {mode === "range" && (
        <>
          <div className="date-fields">
            <DateInput label="מתאריך" value={from} onChange={(iso) => setRange(iso, to)} invalid={showErrors && !from} />
            <DateInput label="עד תאריך" value={to} onChange={(iso) => setRange(from, iso)} invalid={(showErrors && !to) || !!rangeError} />
          </div>
          {rangeError && <p className="err-text" style={{ margin: "6px 0 0" }}>{rangeError}</p>}
        </>
      )}
    </div>
  );
}

// Up to MAX_CITIES cities, each with autocomplete from the national list plus the admin's own
// additions (the question's values). Saved as one answer row per city.
const MAX_CITIES = 3; // the most any city question allows; each sets its own (max_select)
function CityField({ attr, value, onChange }) {
  const max = Math.min(MAX_CITIES, Math.max(1, attr.max_select || 1));
  const cities = value?.cities?.length ? value.cities : [""];
  const set = (next) => onChange({ attribute_id: attr.id, cities: next, free_text: next.map((c) => c.trim()).filter(Boolean).join(", ") });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {cities.map((c, i) => (
        <div key={i} style={{ display: "flex", gap: 6 }}>
          <input
            type="text"
            list="cities-datalist"
            value={c}
            onChange={(e) => set(cities.map((x, j) => (j === i ? e.target.value : x)))}
            placeholder={i === 0 ? "התחל/י להקליד שם עיר/יישוב..." : "עיר נוספת..."}
          />
          {i > 0 && <button type="button" className="btn btn-sm" style={{ flexShrink: 0 }} onClick={() => set(cities.filter((_, j) => j !== i))}>✕</button>}
        </div>
      ))}
      {cities.length < max && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => set([...cities, ""])}>+ עיר נוספת (עד {max})</button>
      )}
    </div>
  );
}

// value shapes stored in an `answers` map (attribute_id -> value):
//   choice:           { attribute_id, value_ids: [...] (max maxPicks), isOther?, free_text?, details?: {valueId: detail} }
//   strict yes/no:    { attribute_id, value_id?, details? }
//   text/number/date: { attribute_id, free_text }  (date also: calendar — "gregorian" | "hebrew")
//   city:             { attribute_id, cities: [...], free_text: cities joined (for display/required checks) }
// all: the whole answers map, so a follow-up (a question of its own) and a question that depends on
// another one can read it; onAnswer saves the answer of any question in it.
const Answers = createContext({ all: {}, attrs: [], onAnswer: () => {} });

// The follow-up questions of the answers picked in a question, each with follow-ups of its own
function Followups({ values, pickedIds }) {
  const { all, onAnswer } = useContext(Answers);
  const list = values.filter((v) => pickedIds.includes(v.id)).flatMap((v) => v.followups || []).sort((a, b) => a.followup_order - b.followup_order);
  if (!list.length) return null;
  return <div className="followup-box">{list.map((f) => <Question key={f.id} attr={f} value={all[f.id]} onChange={onAnswer} />)}</div>;
}

function Question({ attr, value, onChange }) {
  return (
    <QuestionBlock attr={attr} answered={isAnswered(attr, value)}>
      <div className="q-label">{attr.name}{attr.required && <Star />}</div>
      <AttrHint attr={attr} />
      <AttributeField attr={attr} value={value} onChange={onChange} />
    </QuestionBlock>
  );
}

// A list of questions (an item's, or the general ones): those whose conditions hold
export function Questions({ attrs, answers, onAnswer }) {
  return (
    <Answers.Provider value={{ all: answers, attrs, onAnswer }}>
      {shownOf(attrs, answers).map((attr) => <Question key={attr.id} attr={attr} value={answers[attr.id]} onChange={onAnswer} />)}
    </Answers.Provider>
  );
}

// the questions showing now: conditions hold, plus the follow-ups of picked answers (to any depth)
function active(attrs, answers) {
  const followups = (list) => list.flatMap((a) => {
    const picked = pickedIn(answers[a.id]);
    return (a.values || []).filter((v) => picked.has(v.id)).flatMap((v) => (v.followups || []).flatMap((f) => [f, ...followups([f])]));
  });
  const shown = shownOf(attrs, answers);
  return [...shown, ...followups(shown)];
}

// the answers to send for a list of questions: only of those showing
export function answersFor(attrs, answers) {
  const ids = new Set(active(attrs, answers).map((a) => a.id));
  return flattenAnswers(Object.fromEntries(Object.entries(answers).filter(([k]) => ids.has(Number(k)))));
}

// something still has to be filled in: a required question, "אחר" without a text, a needed description
export function questionsMissing(attrs, answers) {
  const shown = active(attrs, answers);
  return detailsMissing(shown, answers) || shown.some((a) => isOtherIncomplete(answers[a.id]) || (a.required && !isAnswered(a, answers[a.id])));
}

// A bus line, with the lines of the company picked in another question (line_of) suggested
let busLines = null; // loaded once, only when such a question shows
function BusLineField({ attr, value, onChange }) {
  const { all, attrs } = useContext(Answers);
  const [lines, setLines] = useState(busLines);
  const [chosen, setChosen] = useState(null); // a line picked from the suggestions, which then close
  useEffect(() => {
    if (!busLines) import("../busLines").then((m) => { busLines = m.BUS_LINES; setLines(busLines); }).catch(() => {});
  }, []);
  const deep = (list) => list.flatMap((q) => [q, ...deep((q.values || []).flatMap((v) => v.followups || []))]);
  const question = deep(attrs).find((q) => q.id === attr.line_of);
  const company = question?.values.find((v) => pickedIn(all[question.id]).has(v.id))?.value;
  const list = lines?.[company];
  const typed = (value?.free_text || "").trim();
  const save = (text) => onChange({ attribute_id: attr.id, free_text: text });
  const found = !list || !typed || typed === chosen ? [] : list.filter(([n, route]) => n.startsWith(typed) || (typed.length > 1 && route.includes(typed))).slice(0, 8);
  return (
    <div>
      <input type="text" value={value?.free_text || ""} placeholder={list ? "התחילו להקליד את מספר הקו או שם עיר..." : undefined} aria-label={attr.name} onChange={(e) => { setChosen(null); save(e.target.value); }} />
      {found.length > 0 && <div className="opts sugg">{found.map(([n, route]) => <button type="button" key={n} className="opt-btn" onClick={() => { setChosen(n); save(n); }}>{n} <span className="muted">{route}</span></button>)}</div>}
      {list && !typed && <div className="info-note">יופיעו הקווים של {company} ({list.length} קווים)</div>}
      {question && !company && <div className="info-note">אחרי שבוחרים חברת אוטובוס, יופיעו כאן הצעות לקווים שלה</div>}
    </div>
  );
}

function AttributeField({ attr, value, onChange }) {
  const showErrors = useContext(ShowErrors);
  const [search, setSearch] = useState("");
  const otherCls = showErrors && !(value?.free_text || "").trim() ? "input-err" : undefined;
  // yes/no: exactly one of the two, never "אחר"
  if (isChoice(attr) && isYesNo(attr) && !attr.is_dropdown) {
    return (
      <div>
        <div className="opts choice">
          {attr.values.map((v) => (
            <button
              key={v.id}
              type="button"
              className={"opt-btn" + (value?.value_id === v.id ? " sel" : "")}
              onClick={() => onChange({ attribute_id: attr.id, value_id: v.id, details: value?.details })}
            >
              {v.value}
            </button>
          ))}
        </div>
        {attr.values.filter((v) => v.detail_kind && v.id === value?.value_id).map((v) => (
          <DetailField key={v.id} v={v} detail={value.details?.[v.id]} onChange={(d) => onChange({ ...value, details: { ...(value.details || {}), [v.id]: d } })} />
        ))}
        <Followups values={attr.values} pickedIds={value?.value_id != null ? [value.value_id] : []} />
      </div>
    );
  }
  if (isChoice(attr)) {
    const selected = value?.value_ids || [];
    const isOther = !!value?.isOther;
    const cap = maxPicks(attr);
    // single choice: a new pick replaces the old one; multi: picks stop at the cap. "אחר" stands
    // alone, so it never counts toward the cap
    const atCap = cap > 1 && selected.length >= cap;
    const buttons = !(attr.is_dropdown && cap === 1);
    const searchable = buttons && attr.values.length >= VALUE_SEARCH_MIN;
    const q = search.trim();
    // already-picked answers stay visible while searching, so they can still be un-picked
    const shown = searchable && q ? attr.values.filter((v) => v.value.includes(q) || selected.includes(v.id)) : attr.values;
    const otherBtn = attr.allow_other !== false && (
      <button
        key="other"
        type="button"
        className={"opt-btn" + (isOther ? " sel" : "")}
        onClick={() => onChange({ attribute_id: attr.id, value_ids: isOther ? selected : [], isOther: !isOther, free_text: value?.free_text, details: value?.details })}
      >
        אחר
      </button>
    );
    const otherAt = otherIndex(attr, shown);
    return (
      <div>
        {attr.is_dropdown && cap === 1 && (
          <select
            aria-label={attr.name} value={isOther ? "other" : selected[0] ?? ""}
            onChange={(e) => onChange({
              attribute_id: attr.id, isOther: e.target.value === "other", free_text: value?.free_text, details: value?.details,
              value_ids: Number(e.target.value) ? [Number(e.target.value)] : [],
            })}
          >
            <option value="">בחירה מהרשימה…</option>
            {[...attr.values.slice(0, otherAt), ...(attr.allow_other !== false ? [{ id: "other", value: "אחר" }] : []), ...attr.values.slice(otherAt)].map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
          </select>
        )}
        {searchable && (
          <input type="text" className="opt-search" placeholder="חיפוש..." value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        {searchable && q && !shown.length && <p className="muted" style={{ margin: "4px 0" }}>לא נמצאו תשובות מתאימות.</p>}
        {buttons && <div className={"opts choice" + (cap > 1 ? " multi" : "")}>
          {shown.map((v, i) => {
            const isSel = selected.includes(v.id);
            const disabled = !isSel && atCap;
            return [i === otherAt && otherBtn, (
              <button
                key={v.id}
                type="button"
                disabled={disabled}
                className={"opt-btn" + (isSel ? " sel" : "")}
                onClick={() => {
                  if (cap === 1) return onChange({ attribute_id: attr.id, value_ids: isSel ? [] : [v.id], details: value?.details });
                  const next = isSel ? selected.filter((id) => id !== v.id) : [...selected, v.id];
                  // "אחר" is exclusive — choosing a listed answer drops it
                  onChange({ attribute_id: attr.id, value_ids: next, details: value?.details });
                }}
              >
                {v.value}
              </button>
            )];
          })}
          {otherAt >= shown.length && otherBtn}
        </div>}
        {attr.values.filter((v) => v.detail_kind && selected.includes(v.id)).map((v) => (
          <DetailField
            key={v.id}
            v={v}
            detail={value?.details?.[v.id]}
            onChange={(d) => onChange({ ...value, attribute_id: attr.id, value_ids: selected, details: { ...(value?.details || {}), [v.id]: d } })}
          />
        ))}
        <Followups values={attr.values} pickedIds={selected} />
        {isOther && (
          <input
            type="text"
            className={otherCls}
            placeholder="לפרט..."
            value={value?.free_text || ""}
            onChange={(e) => onChange({ attribute_id: attr.id, value_ids: selected, isOther: true, free_text: e.target.value, details: value?.details })}
          />
        )}
      </div>
    );
  }
  if (attr.input_type === "number") {
    return (
      <input
        type="number"
        value={value?.free_text || ""}
        onChange={(e) => onChange({ attribute_id: attr.id, free_text: e.target.value })}
      />
    );
  }
  if (attr.input_type === "date") {
    return (
      <DateField
        value={value}
        onChange={(text, calendar, date_mode) => onChange({ attribute_id: attr.id, free_text: text, calendar, date_mode })}
      />
    );
  }
  if (attr.is_busline) {
    return <BusLineField attr={attr} value={value} onChange={onChange} />;
  }
  if (attr.is_city) {
    return <CityField attr={attr} value={value} onChange={onChange} />;
  }
  return (
    <input
      type="text"
      value={value?.free_text || ""}
      onChange={(e) => onChange({ attribute_id: attr.id, free_text: e.target.value })}
    />
  );
}

// flattens the {attribute_id: value} map into the flat [{attribute_id, value_id|free_text}] array
// the backend expects — one row per selected value for multi-select attributes.
function flattenAnswers(answers) {
  const out = [];
  for (const a of Object.values(answers)) {
    if (!a) continue;
    if (a.cities) {
      for (const c of a.cities.map((x) => x.trim()).filter(Boolean)) out.push({ attribute_id: a.attribute_id, free_text: c });
    } else if (a.value_ids) {
      for (const vid of a.value_ids) out.push({ attribute_id: a.attribute_id, value_id: vid, free_text: detailText(a.details?.[vid]) || undefined });
      if (a.isOther && a.free_text) out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    } else if (a.isOther) {
      if (a.free_text) out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    } else if (a.value_id != null) {
      out.push({ attribute_id: a.attribute_id, value_id: a.value_id, free_text: detailText(a.details?.[a.value_id]) || undefined });
    } else if (a.free_text) {
      out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    }
  }
  return out;
}

// "אחר" is only a real answer once free text backs it up — used to gate the "המשך" buttons so a
// half-picked "אחר" (chosen but not typed) can't silently vanish (flattenAnswers would just drop it).
function isOtherIncomplete(v) {
  return !!v?.isOther && !(v?.free_text || "").trim();
}

// whether `value` counts as a real answer to `attr` — used to enforce admin-marked required questions
function isAnswered(attr, value) {
  if (!value) return false;
  if (isChoice(attr)) {
    if (value.value_id != null) return true; // strict yes/no gate
    if (value.value_ids?.length) return true; // choice, up to 2
    return !!value.isOther && !!(value.free_text || "").trim();
  }
  return !!(value.free_text || "").trim();
}

// a question block; framed red when the step was submitted while this required question is unanswered
export function QuestionBlock({ attr, answered, children }) {
  const showErrors = useContext(ShowErrors);
  const missing = showErrors && attr.required && !answered;
  return (
    <div className={"q-block" + (missing ? " q-err" : "")}>
      {children}
      {missing && <div className="q-err-msg">{isChoice(attr) ? "יש לבחור תשובה" : "יש למלא את השדה"}</div>}
    </div>
  );
}
