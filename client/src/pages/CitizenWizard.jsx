import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { formatAnswerValue } from "../format";
import { UiTexts, makeText, useText } from "../uiTexts";
import { shownOf } from "../conditions";
import { ISRAELI_CITIES } from "../cities";
import { gematria, hebrewLabel, hebrewParts } from "../hebrewDate";

const STEPS = ["פריט", "פרטים", "מיקום ותאריך", "פרטי קשר"];
// the report summary isn't shown in the form any more — it will be sent by email; kept for that
const SHOW_SUMMARY = false;
const MAX_LINKED = 4;
// "what was inside it?" — once the reporter answers yes, at least MIN_CONTENTS items are required
const MAX_CONTENTS = 5;
const MIN_CONTENTS = 2;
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

const VALUE_SEARCH_MIN = 12; // from this many answer options, offer a search box above them

// true once the reporter pressed "המשך" on a step that still has missing fields — from then on
// every unfilled "אחר" text box and unanswered required question on that step gets a red frame
const ShowErrors = createContext(false);

// the question type drives the answer widget: single/multi are choice lists (multi allows up to
// max_select picks), text/number are typed in — whatever values a text question may still carry
const isChoice = (attr) => (attr.input_type === "single" || attr.input_type === "multi") && attr.values?.length > 0;
const maxPicks = (attr) => (attr.input_type === "multi" ? attr.max_select || 2 : 1);

function attrLabel(attr) {
  return attr.name;
}

// the small grey line under a question: how many answers may be picked
function AttrHint({ attr }) {
  if (!isChoice(attr) || maxPicks(attr) <= 1) return null;
  return <div className="fhint">אפשר לסמן עד {maxPicks(attr)}</div>;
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

// Up to MAX_PHOTOS photos of the item, shrunk in the browser (max 1280px, JPEG) before upload.
const MAX_PHOTOS = 2;
function shrinkImage(file, maxSide = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", 0.82);
      URL.revokeObjectURL(img.src);
      resolve({ mime: "image/jpeg", data: url.split(",")[1], preview: url });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function PhotoPicker({ photos, setPhotos }) {
  const text = useText();
  const [error, setError] = useState(null);
  async function add(e) {
    setError(null);
    const files = [...e.target.files].slice(0, MAX_PHOTOS - photos.length);
    e.target.value = "";
    try {
      const shrunk = await Promise.all(files.map((f) => shrinkImage(f)));
      setPhotos((p) => [...p, ...shrunk].slice(0, MAX_PHOTOS));
    } catch {
      setError("לא הצלחנו לקרוא את הקובץ. נא לבחור תמונה (JPG/PNG).");
    }
  }
  return (
    <div className="q-block">
      <label>{text("photos_label")} (לא חובה, עד {MAX_PHOTOS})</label>
      <div className="photo-row">
        {photos.map((p, i) => (
          <div className="photo-thumb" key={i}>
            <img src={p.preview} alt={`תמונה ${i + 1}`} />
            <button type="button" className="btn btn-sm" onClick={() => setPhotos((all) => all.filter((_, j) => j !== i))}>✕ הסר</button>
          </div>
        ))}
        {photos.length < MAX_PHOTOS && (
          <label className="photo-add">
            📷 הוספת תמונה
            <input type="file" accept="image/*" multiple onChange={add} style={{ display: "none" }} />
          </label>
        )}
      </div>
      {error && <p className="err-text">{error}</p>}
    </div>
  );
}

const isValidEmail = (t) => !t || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.trim());
// whether a contact field's value is acceptable (problem text, or null when fine)
function contactProblem(field, text) {
  const t = (text || "").trim();
  if (field.required && !t) return "שדה חובה";
  if (field.field_type === "tel" && !isValidPhone(t)) return "מספר טלפון לא תקין";
  if (field.field_type === "email" && !isValidEmail(t)) return "כתובת אימייל לא תקינה";
  return null;
}

// value shapes stored in an `answers` map (attribute_id -> value):
//   choice:           { attribute_id, value_ids: [...] (max maxPicks), isOther?, free_text?, details?: {valueId: detail} }
//   strict yes/no:    { attribute_id, value_id? , isOther?, free_text? }
//   text/number/date: { attribute_id, free_text }  (date also: calendar — "gregorian" | "hebrew")
//   city:             { attribute_id, cities: [...], free_text: cities joined (for display/required checks) }
// The follow-up questions of the answers picked in a question (asked only while that answer is
// picked). allAnswers/onAnswer are the whole answers map and its setter, since a follow-up is a
// question of its own; its answer remembers parent_value_id so it's dropped if the answer is unpicked.
function Followups({ values, pickedIds, allAnswers, onAnswer }) {
  if (!allAnswers) return null;
  const fus = values.filter((v) => pickedIds.includes(v.id)).flatMap((v) => (v.followups || []).map((fu) => ({ fu, parent: v.id })));
  if (!fus.length) return null;
  return (
    <div className="followup-box">
      {fus.map(({ fu, parent }) => (
        <QuestionBlock key={fu.id} attr={fu} answered={isAnswered(fu, allAnswers[fu.id])}>
          <div className="q-label">↳ {attrLabel(fu)}{fu.required && <span style={{ color: "#b91c1c" }}> *</span>}</div>
          <AttrHint attr={fu} />
          <AttributeField attr={fu} value={allAnswers[fu.id]} onChange={(a) => onAnswer({ ...a, parent_value_id: parent })} />
        </QuestionBlock>
      ))}
    </div>
  );
}

// every follow-up question currently showing (its answer is picked), for required/"אחר" checks
function activeFollowups(attrs, answers) {
  const picked = pickedValueIds(answers);
  return attrs.flatMap((a) => (a.values || []).filter((v) => picked.has(v.id)).flatMap((v) => v.followups || []));
}

// the answers to send for one set of item questions: only questions showing (their conditions
// hold) and the follow-ups of picked answers
function answersFor(attrs, answers) {
  const shown = shownOf(attrs, answers);
  const ids = new Set([...shown, ...activeFollowups(shown, answers)].map((a) => a.id));
  return flattenAnswers(Object.fromEntries(Object.entries(answers).filter(([k]) => ids.has(Number(k)))));
}

function pickedValueIds(answers) {
  const ids = new Set();
  for (const a of Object.values(answers)) {
    if (!a) continue;
    for (const id of a.value_ids || []) ids.add(id);
    if (a.value_id != null) ids.add(a.value_id);
  }
  return ids;
}

function AttributeField({ attr, value, onChange, allAnswers, onAnswer }) {
  const showErrors = useContext(ShowErrors);
  const [search, setSearch] = useState("");
  const otherCls = showErrors && !(value?.free_text || "").trim() ? "input-err" : undefined;
  // yes/no: exactly one of the two, never "אחר"
  if (isChoice(attr) && isYesNo(attr)) {
    return (
      <div>
        <div className="opts choice">
          {attr.values.map((v) => (
            <button
              key={v.id}
              type="button"
              className={"opt-btn" + (value?.value_id === v.id ? " sel" : "")}
              onClick={() => onChange({ attribute_id: attr.id, value_id: v.id })}
            >
              {v.value}
            </button>
          ))}
        </div>
        <Followups values={attr.values} pickedIds={value?.value_id != null ? [value.value_id] : []} allAnswers={allAnswers} onAnswer={onAnswer} />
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
    const searchable = attr.values.length >= VALUE_SEARCH_MIN;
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
        {searchable && (
          <input type="text" className="opt-search" placeholder="חיפוש..." value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        {searchable && q && !shown.length && <p className="muted" style={{ margin: "4px 0" }}>לא נמצאו תשובות מתאימות.</p>}
        <div className={"opts choice" + (cap > 1 ? " multi" : "")}>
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
        </div>
        {attr.values.filter((v) => v.detail_kind && selected.includes(v.id)).map((v) => (
          <DetailField
            key={v.id}
            v={v}
            detail={value?.details?.[v.id]}
            onChange={(d) => onChange({ ...value, attribute_id: attr.id, value_ids: selected, details: { ...(value?.details || {}), [v.id]: d } })}
          />
        ))}
        <Followups values={attr.values} pickedIds={selected} allAnswers={allAnswers} onAnswer={onAnswer} />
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
        onChange={(text, calendar, date_mode) => onChange({ attribute_id: attr.id, free_text: text, calendar, date_mode, parent_value_id: value?.parent_value_id })}
      />
    );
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
  const picked = pickedValueIds(answers);
  for (const a of Object.values(answers)) {
    if (!a) continue;
    if (a.parent_value_id && !picked.has(a.parent_value_id)) continue;
    if (a.cities) {
      for (const c of a.cities.map((x) => x.trim()).filter(Boolean)) out.push({ attribute_id: a.attribute_id, free_text: c });
    } else if (a.value_ids) {
      for (const vid of a.value_ids) out.push({ attribute_id: a.attribute_id, value_id: vid, free_text: detailText(a.details?.[vid]) || undefined });
      if (a.isOther && a.free_text) out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    } else if (a.isOther) {
      if (a.free_text) out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    } else if (a.value_id != null) {
      out.push({ attribute_id: a.attribute_id, value_id: a.value_id });
    } else if (a.free_text) {
      out.push({ attribute_id: a.attribute_id, free_text: a.free_text });
    }
  }
  return out;
}

// Israeli phone number: mobile/07x numbers have 10 digits, landlines (02/03/04/08/09) have 9.
// Spaces, dashes and a +972 prefix are accepted. Empty counts as valid (the field is optional).
function isValidPhone(text) {
  const digits = (text || "").replace(/[\s\-()]/g, "").replace(/^\+972/, "0");
  if (!digits) return true;
  if (/^0[57]\d{8}$/.test(digits)) return true;
  return /^0[23489]\d{7}$/.test(digits);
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
function QuestionBlock({ attr, answered, children }) {
  const showErrors = useContext(ShowErrors);
  const missing = showErrors && attr.required && !answered;
  return (
    <div className={"q-block" + (missing ? " q-err" : "")}>
      {children}
      {missing && <div className="q-err-msg">{isChoice(attr) ? "יש לבחור תשובה" : "יש למלא את השדה"}</div>}
    </div>
  );
}

// Lets the reporter find an item either by browsing category -> sub-category -> item, or by
// typing a free-text search across the whole catalog — one method at a time, toggled by a tab bar.
// Reports the chosen item ({id, name}) up via onSelect; null when nothing is chosen (yet).
// primary: the report's own item (step 1) — a required label with a hint, and once an item is picked
// it shows as a chip with "שינוי" instead of the search box (demo design)
function ItemPicker({ categories, searchLabel, onSelect, selectedItemId, selectedName, primary = false }) {
  const text = useText();
  const [mode, setMode] = useState("search"); // search first — it's the fastest path for most people
  const [mainId, setMainId] = useState(null);
  const [subId, setSubId] = useState(null);
  const [items, setItems] = useState([]);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false); // true while the debounce/fetch for the current query is still in flight

  const main = categories.find((m) => m.id === mainId);
  const subs = main?.subs || [];

  // skip a step when it has only one possible choice — there's nothing to actually pick
  useEffect(() => {
    if (subs.length === 1 && subId !== subs[0].id) setSubId(subs[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainId, subs.length]);

  useEffect(() => {
    if (subId) api.getItems(subId).then(setItems);
    else setItems([]);
  }, [subId]);

  useEffect(() => {
    if (items.length === 1) onSelect(items[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // "אין תוצאות" must only show once a search for the CURRENT query has actually come back empty —
  // not while the debounce/fetch is still pending, and not with a stale result from a query that's
  // since changed.
  useEffect(() => {
    const q = query.trim();
    if (mode !== "search" || !q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      api.searchItems(q).then((res) => {
        if (cancelled) return;
        setSearchResults(res);
        setSearching(false);
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, mode]);

  function switchMode(next) {
    if (next === mode) return;
    setMode(next);
    setMainId(null);
    setSubId(null);
    setQuery("");
    setSearchResults([]);
    setSearching(false);
    onSelect(null);
  }

  return (
    <>
      {mode === "category" && (
        <>
          <p className="info-note">
            <a href="#" onClick={(e) => { e.preventDefault(); switchMode("search"); }}>→ חזרה לחיפוש</a>
          </p>
          <div className="q-block">
            <label>קטגוריה ראשית</label>
            <select value={mainId || ""} onChange={(e) => { setMainId(Number(e.target.value) || null); setSubId(null); onSelect(null); }}>
              <option value="">— בחר קטגוריה —</option>
              {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          {mainId && subs.length > 1 && (
            <div className="q-block">
              <label>תת-קטגוריה</label>
              <select value={subId || ""} onChange={(e) => { setSubId(Number(e.target.value) || null); onSelect(null); }}>
                <option value="">— בחר תת-קטגוריה —</option>
                {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          {subId && items.length > 1 && (
            <div className="q-block">
              <label>פריט</label>
              <select
                value={selectedItemId || ""}
                onChange={(e) => onSelect(items.find((it) => it.id === Number(e.target.value)) || null)}
              >
                <option value="">— בחר פריט —</option>
                {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
              </select>
            </div>
          )}
        </>
      )}

      {mode === "search" && primary && selectedItemId && (
        <div className="q-block">
          <div className="q-label">{searchLabel}<span style={{ color: "#b91c1c" }}> *</span></div>
          <div className="picked">
            <span className="pickname">{selectedName}</span>
            <button type="button" className="btn btn-sm" onClick={() => { onSelect(null); setQuery(""); }}>שינוי</button>
          </div>
        </div>
      )}

      {mode === "search" && !(primary && selectedItemId) && (
        <div className="q-block">
          {primary ? (
            <>
              <div className="q-label">{searchLabel}<span style={{ color: "#b91c1c" }}> *</span></div>
              <div className="fhint">כתבו במילים שלכם, למשל: ארנק, ת"ז, פלאפון, שרשרת</div>
            </>
          ) : (
            <label>{searchLabel || text("which_item")}</label>
          )}
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={primary ? "התחילו להקליד..." : "למשל: מעיל, ארנק, משקפיים..."} autoFocus={window.self === window.top} /* not inside the admin's preview frame: it would scroll the admin page */ />
          {query.trim() && searching && <div className="loading"><span className="spinner" /> מחפש...</div>}
          {searchResults.length > 0 && (
            <div className="opts sugg">
              {searchResults.map((it) => (
                <button
                  type="button"
                  key={it.id}
                  className={"opt-btn" + (selectedItemId === it.id ? " sel" : "")}
                  onClick={() => onSelect(it)}
                >
                  {it.name}
                </button>
              ))}
            </div>
          )}
          {query.trim() && !searching && !searchResults.length && (
            <p className="muted">
              אין תוצאות. <a href="#" onClick={(e) => { e.preventDefault(); switchMode("category"); }}>בחר/י לפי קטגוריה</a>
            </p>
          )}
        </div>
      )}
    </>
  );
}

// The "was this inside something?" options for the reported item — that item's own list, set by
// the admin per item. When the admin hasn't set a list for it, the regular catalog search is offered.
function ContainerPicker({ forItemId, categories, onSelect, selectedItemId }) {
  const [options, setOptions] = useState(null);
  useEffect(() => {
    if (forItemId) api.getItemContainers(forItemId).then(setOptions);
  }, [forItemId]);
  if (options === null) return null;
  if (!options.length) return <ItemPicker categories={categories} selectedItemId={selectedItemId} onSelect={onSelect} />;
  return (
    <div className="q-block">
      <label>בחר/י מהרשימה</label>
      <div className="opts sugg">
        {options.map((it) => (
          <button
            type="button"
            key={it.id}
            className={"opt-btn" + (selectedItemId === it.id ? " sel" : "")}
            onClick={() => onSelect(it)}
          >
            {it.name}
          </button>
        ))}
      </div>
    </div>
  );
}

// A self-contained item picker + attributes card, used for container / contents / nearby items.
// Reports its current {item_id, item_answers} up to the parent on every change.
// containerMode: when set (the "was this inside something?" flow), the reporter picks from the
// reported item's own ContainerPicker list (containerFor) instead of the full ItemPicker.
// allowNestedContents: when set (also only the "was this inside something?" flow), and the chosen
// container item can itself contain things, offer adding up to 3 more items found in that same
// container (the original item already takes up one of its 4 slots).
function SubReportPicker({ categories, label, onChange, onRemove, containerMode, containerFor, allowNestedContents, originalItemName }) {
  const text = useText();
  const [item, setItem] = useState(null); // {id, name}
  const [itemMeta, setItemMeta] = useState(null);
  const [itemAttrs, setItemAttrs] = useState([]);
  const [answers, setAnswers] = useState({});
  const [nestedContents, setNestedContents] = useState([]);

  useEffect(() => {
    if (item) {
      api.getItemAttributes(item.id).then(setItemAttrs);
      if (allowNestedContents) api.getItem(item.id).then(setItemMeta);
    } else {
      setItemAttrs([]);
      setItemMeta(null);
    }
    setAnswers({});
    setNestedContents([]);
  }, [item?.id]);

  useEffect(() => {
    onChange(
      item
        ? {
            item_id: item.id,
            item_name: item.name,
            item_answers: answersFor(itemAttrs, answers),
            contents: nestedContents.filter((c) => c.value).map((c) => c.value),
            incomplete: Object.values(answers).some(isOtherIncomplete) || detailsMissing(shownOf(itemAttrs, answers), answers) || nestedContents.some((c) => c.value?.incomplete),
          }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, answers, nestedContents]);

  return (
    <div className="card" style={{ marginTop: 10, background: "#f8fafc" }}>
      <div className="card-b">
        <div className="form-actions" style={{ marginBottom: 8 }}>
          <span className="muted">{label}</span>
          {onRemove && <button type="button" className="btn btn-sm" onClick={onRemove}>✕ הסר</button>}
        </div>

        {containerMode ? (
          <ContainerPicker forItemId={containerFor} categories={categories} selectedItemId={item?.id} onSelect={setItem} />
        ) : (
          <ItemPicker categories={categories} selectedItemId={item?.id} onSelect={setItem} />
        )}

        {item && containerMode && (
          <p className="attrs-intro">התכונות הבאות מתארות את ה{item.name}:</p>
        )}
        {item && shownOf(itemAttrs, answers).map((attr, i) => (
          <div className="q-block" key={attr.id}>
            <div className="q-label"><span className="q-num">{i + 1}</span>{attrLabel(attr)}</div>
            <AttrHint attr={attr} />
            <AttributeField
              attr={attr}
              value={answers[attr.id]}
              onChange={(a) => setAnswers((p) => ({ ...p, [attr.id]: a }))}
              allAnswers={answers}
              onAnswer={(a) => setAnswers((p) => ({ ...p, [a.attribute_id]: a }))}
            />
          </div>
        ))}
        {item && !itemAttrs.length && <p className="muted">לפריט זה אין שאלות נוספות.</p>}

        {allowNestedContents && itemMeta?.can_contain_items && (
          <div style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: 10, marginTop: 10 }}>
            <div className="q-block">
              <div className="q-label">{text("contents_of", { "פריט": itemMeta.name || item.name })}</div>
              <div className="nested-orig">1. {originalItemName} (הפריט המקורי)</div>
            </div>
            <LinkedItemsList
              title={text("contents_title")}
              prompt={text("more_contents_prompt", { "פריט": itemMeta.name || "פריט" })}
              hint="ניתן להוסיף עד 3 פריטים נוספים שהיו יחד עם הפריט המקורי."
              items={nestedContents}
              setItems={setNestedContents}
              categories={categories}
              maxItems={MAX_LINKED - 1}
              startNumber={2}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function LinkedItemsList({ title, prompt, hint, items, setItems, categories, containerMode, containerFor, allowNestedContents, originalItemName, maxItems = MAX_LINKED, minItems = 0, startNumber = 1 }) {
  const [asking, setAsking] = useState(items.length > 0 ? true : null);

  // on "yes", open the pickers straight away — one for a single-item list (e.g. the container),
  // or as many as the list requires (minItems), so there's no extra "+ add" click
  function answerYes() {
    setAsking(true);
    const open = Math.max(minItems, maxItems === 1 ? 1 : 0);
    if (items.length < open) {
      setItems((prev) => [...prev, ...Array.from({ length: open - prev.length }, () => ({ key: Date.now() + Math.random(), value: null }))]);
    }
  }

  return (
    <div className="q-block">
      <div className="q-label">{prompt}</div>
      <div className="opts choice" style={{ marginBottom: 6 }}>
        <button type="button" className={"opt-btn" + (asking === true ? " sel" : "")} onClick={asking === true ? () => { setAsking(null); setItems([]); } : answerYes}>כן</button>
        <button type="button" className={"opt-btn" + (asking === false ? " sel" : "")} onClick={() => { setAsking(asking === false ? null : false); setItems([]); }}>לא</button>
      </div>
      {asking === true && (
        <>
          {hint && <p className="muted" style={{ marginTop: 0 }}>{hint}</p>}
          {items.map((it, i) => (
            <SubReportPicker
              key={it.key}
              categories={categories}
              label={maxItems === 1 ? title : `${title} ${startNumber + i}`}
              containerMode={containerMode}
              containerFor={containerFor}
              allowNestedContents={allowNestedContents}
              originalItemName={originalItemName}
              onChange={(val) => setItems((prev) => prev.map((x, idx) => (idx === i ? { ...x, value: val } : x)))}
              onRemove={maxItems === 1 || items.length <= minItems ? undefined : () => setItems((prev) => prev.filter((_, idx) => idx !== i))}
            />
          ))}
          {items.length < maxItems && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginTop: 8 }}
              onClick={() => setItems((prev) => [...prev, { key: Date.now() + Math.random(), value: null }])}
            >
              + הוסף פריט ({items.length}/{maxItems})
            </button>
          )}
        </>
      )}
    </div>
  );
}

// repMode: a rep filling the form for someone who phoned in — after sending, she lands on her
// search/matches screen with this report selected instead of the "sent" confirmation.
// preview: shown inside the admin screen (an iframe on /preview or /preview/<item id>) — starts on
// that item's questions, any step can be opened from the top, and nothing is ever sent.
export default function CitizenWizard({ repMode = false, preview = false }) {
  const navigate = useNavigate();
  const { itemId: previewItemId } = useParams();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(preview ? Number(searchParams.get("step")) || 0 : 0);
  const [type, setType] = useState("lost");
  const [categories, setCategories] = useState([]);
  const [item, setItem] = useState(null); // {id, name}
  const [itemMeta, setItemMeta] = useState(null); // { can_be_contained, can_have_nearby, can_contain_items, is_other_placeholder }
  const [itemAttrs, setItemAttrs] = useState([]);
  const [universalAttrs, setUniversalAttrs] = useState([]);
  const [answers, setAnswers] = useState({}); // attribute_id -> value (item + universal together)
  const [otherItemText, setOtherItemText] = useState(""); // mandatory when itemMeta.is_other_placeholder
  const [freeText, setFreeText] = useState(""); // "תיאור נוסף/הערה" — one combined field
  const [contact, setContact] = useState({ contact_name: "", contact_phone: "", contact_phone2: "", contact_email: "" });
  const [contactFields, setContactFields] = useState([]); // the "פרטי קשר" fields, as the admin set them up
  const [contactExtra, setContactExtra] = useState({}); // answers of admin-added contact fields: field id -> text
  const [photos, setPhotos] = useState([]);
  const [submitted, setSubmitted] = useState(null);
  const [showErrors, setShowErrors] = useState(false);

  const [unitExtra, setUnitExtra] = useState(null); // a non-number "how many?" answer ("לא ידוע") — one description
  const [unitCount, setUnitCount] = useState(1); // multi-unit items: how many were lost/found together
  const [unitAnswers, setUnitAnswers] = useState([]); // answers maps for units 2..unitCount (unit 1 uses `answers`)
  const [contents, setContents] = useState([]); // "what was inside" — SubReportPicker entries
  const [containerItems, setContainerItems] = useState([]); // "was it inside something" — max 1
  const [nearbyItems, setNearbyItems] = useState([]); // "items found nearby"

  // places the admin added to any city question, offered in every city field next to the national list
  const extraCities = [...universalAttrs, ...itemAttrs]
    .flatMap((a) => [a, ...(a.values || []).flatMap((v) => v.followups || [])])
    .filter((a) => a.is_city)
    .flatMap((a) => (a.values || []).map((v) => v.value));
  const [uiTexts, setUiTexts] = useState({}); // fixed wording the admin changed
  const text = makeText(uiTexts);
  useEffect(() => { api.getUiTexts().then(setUiTexts).catch(() => {}); }, []); // falls back to the defaults
  useEffect(() => { api.getCategories().then(setCategories); }, []);
  useEffect(() => { api.getUniversalAttributes().then(setUniversalAttrs); }, []);
  useEffect(() => { api.getContactFields().then(setContactFields); }, []);
  useEffect(() => {
    if (!preview || !previewItemId) return;
    api.getItem(previewItemId).then((it) => { setItem({ id: it.id, name: it.name }); setStep(1); }).catch(() => {});
  }, [preview, previewItemId]);
  useEffect(() => {
    if (item) {
      api.getItemAttributes(item.id).then(setItemAttrs);
      api.getItem(item.id).then(setItemMeta);
    } else {
      setItemAttrs([]);
      setItemMeta(null);
    }
    setContents([]);
    setUnitCount(1);
    setUnitExtra(null);
    setUnitAnswers([]);
    setContainerItems([]);
    setNearbyItems([]);
    setOtherItemText("");
  }, [item?.id]);

  const setAnswer = (a) => setAnswers((prev) => ({ ...prev, [a.attribute_id]: a }));
  const itemName = item?.name || "הפריט";

  // answered "yes" to "what was inside?" (so pickers are open) but fewer than MIN_CONTENTS items chosen
  const contentsTooFew = contents.length > 0 && contents.filter((c) => c.value).length < MIN_CONTENTS;
  // blocks "המשך": an "אחר" picked but not typed in, or an admin-marked-required question left unanswered
  const multiUnit = !!itemMeta?.multi_unit && !!itemMeta.units_prompt && unitCount > 1;
  const extraUnits = multiUnit ? Array.from({ length: unitCount - 1 }, (_, i) => unitAnswers[i] || {}) : [];
  // the item questions showing for one unit's answers ("show only if…" conditions)
  const shownItems = (ans) => shownOf(itemAttrs, ans);
  const unitIncomplete = (ans) =>
    detailsMissing([...shownItems(ans), ...activeFollowups(shownItems(ans), ans)], ans) ||
    [...shownItems(ans), ...activeFollowups(shownItems(ans), ans)].some((a) => isOtherIncomplete(ans[a.id]) || (a.required && !isAnswered(a, ans[a.id])));
  // answered "yes" to "was it inside something?" / "items nearby?" but left a picker empty
  const linkedMissing = containerItems.some((c) => !c.value) || nearbyItems.some((n) => !n.value);
  const setUnitAnswer = (u) => (u === 0 ? setAnswer : (a) => setUnitAnswers((prev) => {
    const next = [...prev];
    next[u - 1] = { ...(next[u - 1] || {}), [a.attribute_id]: a };
    return next;
  }));
  const step1Incomplete =
    unitIncomplete(answers) ||
    extraUnits.some(unitIncomplete) ||
    contentsTooFew ||
    linkedMissing ||
    contents.some((c) => c.value?.incomplete) ||
    containerItems.some((c) => c.value?.incomplete) ||
    nearbyItems.some((n) => n.value?.incomplete);
  // a base question with conditions is asked only while they hold (see conditions.js)
  const shownUniversal = shownOf(universalAttrs, answers);
  const step2Incomplete = detailsMissing([...shownUniversal, ...activeFollowups(shownUniversal, answers)], answers) || [...shownUniversal, ...activeFollowups(shownUniversal, answers)].some(
    (a) => isOtherIncomplete(answers[a.id]) || (a.required && !isAnswered(a, answers[a.id]))
  );

  function goTo(next) {
    setShowErrors(false);
    setStep(next);
  }

  // advance only when the current step is complete; otherwise frame the missing fields in red
  function tryNext(incomplete, next) {
    if (!incomplete) return goTo(next);
    setShowErrors(true);
    setTimeout(() => document.querySelector(".q-err, .input-err, .err-text")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  }

  async function submit() {
    if (preview) return window.alert("זו תצוגה מקדימה, הדיווח לא נשלח.");
    // a question's follow-ups are saved with it (flattenAnswers drops those whose answer isn't picked)
    const itemAttrIds = new Set([...shownItems(answers), ...activeFollowups(shownItems(answers), answers)].map((a) => a.id));
    const universalAttrIds = new Set([...shownUniversal, ...activeFollowups(shownUniversal, answers)].map((a) => a.id));
    const pick = (ids) => Object.fromEntries(Object.entries(answers).filter(([k]) => ids.has(Number(k))));

    const payload = {
      type,
      item_id: item.id,
      free_text: freeText,
      other_item_text: itemMeta?.is_other_placeholder ? otherItemText.trim() : null,
      ...contact,
      item_answers: flattenAnswers(pick(itemAttrIds)),
      units: extraUnits.map((ans) => answersFor(itemAttrs, ans)),
      universal_answers: flattenAnswers(pick(universalAttrIds)),
      contents: contents.filter((c) => c.value).map((c) => c.value),
      container: containerItems[0]?.value || null,
      nearby: nearbyItems.filter((n) => n.value).map((n) => n.value),
      photos: photos.map(({ mime, data }) => ({ mime, data })),
      contact_values: contactExtra,
      units_label: itemMeta?.multi_unit ? unitExtra : null,
    };
    const r = await api.createReport(payload);
    if (repMode) return navigate(`/rep?report=${r.id}&type=${type}`);
    setSubmitted(r.id);
  }

  if (submitted) {
    return (
      <div className="page page-center">
        <div className="card">
          <div className="card-h">הדיווח נשלח בהצלחה</div>
          <div className="card-b">
            <p>מספר דיווח: <b>#{submitted}</b></p>
            <p className="info-note">נציגינו יטפלו בפנייה בהקדם. עדכון יישלח לפרטי ההתקשרות שסיפקת.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <UiTexts.Provider value={uiTexts}>
    <ShowErrors.Provider value={showErrors}>
    <div className="page page-center">
      {repMode && (
        <div className="rep-banner">
          <span>📞 דיווח טלפוני — הנציגה ממלאת את הטופס עבור המתקשר/ת</span>
          <button className="btn btn-sm" onClick={() => navigate("/rep")}>→ חזרה למסך הנציגה</button>
        </div>
      )}
      <datalist id="cities-datalist">
        {[...new Set([...ISRAELI_CITIES, ...extraCities])].map((c) => <option key={c} value={c} />)}
      </datalist>
      {preview && <div className="preview-banner">תצוגה מקדימה: כך המדווחים רואים את הטופס. אפשר ללחוץ על כל שלב למעלה. שום דבר לא נשלח.</div>}
      {!repMode && <h1 className="form-title">דיווח על אבדה או מציאה</h1>}
      <div className="progress-wrap">
        {STEPS.map((s, i) => (
          <div
            className={"step-label" + (i === step ? " cur" : "") + (i < step ? " ok" : "") + (preview || i < step ? " can-jump" : "")}
            key={s}
            onClick={() => { if (preview || i < step) goTo(i); }}
          >
            <div className={"step-dot" + (i < step ? " done" : i === step ? " act" : "")}>
              {i < step ? "✓" : i + 1}
            </div>
            <span>{s}</span>
          </div>
        ))}
      </div>

      <div style={{ display: step === 0 ? undefined : "none" }}>
      <div className="card">
          <div className="card-h">מה נאבד / מה נמצא</div>
          <div className="card-b">
            <div className="q-block">
              <div className="q-label">אבדה או מציאה?<span style={{ color: "#b91c1c" }}> *</span></div>
              <div className="opts choice">
                <button type="button" className={"opt-btn" + (type === "lost" ? " sel" : "")} onClick={() => setType("lost")}>איבדתי משהו</button>
                <button type="button" className={"opt-btn" + (type === "found" ? " sel" : "")} onClick={() => setType("found")}>מצאתי משהו</button>
              </div>
            </div>

            <ItemPicker primary categories={categories} searchLabel="מה היה הפריט?" selectedItemId={item?.id} selectedName={item?.name} onSelect={setItem} />

            {itemMeta?.is_other_placeholder && (
              <div className="q-block">
                <label>{text("other_item_prompt", { "איבדת/מצאת": type === "lost" ? "איבדת" : "מצאת" })}</label>
                <input
                  type="text"
                  className={showErrors && !otherItemText.trim() ? "input-err" : undefined}
                  value={otherItemText}
                  onChange={(e) => setOtherItemText(e.target.value)}
                  placeholder="לפרט מה הפריט..."
                />
              </div>
            )}

          </div>
      </div>
            <div className="form-actions">
              <button
                className="btn btn-pr btn-lg"
                disabled={!item}
                onClick={() => tryNext(itemMeta?.is_other_placeholder && !otherItemText.trim(), 1)}
              >
                הבא
              </button>
              <span />
            </div>
      </div>

      <div style={{ display: step === 1 ? undefined : "none" }}>
      <div className="card">
          <div className="card-h">פרטי הפריט</div>
          <div className="card-b">
            {itemMeta?.multi_unit && itemMeta.units_prompt && (
              <div className="q-block">
                <div className="q-label">{itemMeta.units_prompt}</div>
                <div className="opts choice">
                  {Array.from({ length: itemMeta.max_units || 5 }, (_, i) => i + 1).map((n) => (
                    <button key={n} type="button" className={"opt-btn" + (unitCount === n && !unitExtra ? " sel" : "")} onClick={() => { setUnitCount(n); setUnitExtra(null); }}>
                      {n}
                    </button>
                  ))}
                  {(itemMeta.units_extras || []).map((label) => (
                    <button key={label} type="button" className={"opt-btn" + (unitExtra === label ? " sel" : "")} onClick={() => { setUnitCount(1); setUnitExtra(unitExtra === label ? null : label); }}>
                      {label}
                    </button>
                  ))}
                </div>
                {unitCount > 1 && itemMeta.units_hint && <p className="muted" style={{ margin: "6px 0 0" }}>{itemMeta.units_hint}</p>}
              </div>
            )}
            {[answers, ...extraUnits].map((unitAns, u) => itemAttrs.length > 0 && (
              <div key={u} className="desc-panel">
                <div className="desc-panel-h">תיאור: {itemName}{multiUnit ? ` ${u + 1}` : ""}</div>
                {shownItems(unitAns).map((attr, i) => (
                  <QuestionBlock key={attr.id} attr={attr} answered={isAnswered(attr, unitAns[attr.id])}>
                    <div className="q-label"><span className="q-num">{i + 1}</span>{attrLabel(attr)}{attr.required && <span style={{ color: "#b91c1c" }}> *</span>}</div>
                    <AttrHint attr={attr} />
                    <AttributeField
                      attr={attr}
                      value={unitAns[attr.id]}
                      onChange={setUnitAnswer(u)}
                      allAnswers={unitAns}
                      onAnswer={setUnitAnswer(u)}
                    />
                  </QuestionBlock>
                ))}
              </div>
            ))}

            {itemMeta?.can_contain_items && (
              <LinkedItemsList
                title={text("contents_title")}
                prompt={text("contents_prompt", { "פריט": itemName })}
                hint={`יש להזין לפחות ${MIN_CONTENTS} פריטים (ניתן עד ${MAX_CONTENTS})`}
                maxItems={MAX_CONTENTS}
                minItems={MIN_CONTENTS}
                items={contents}
                setItems={setContents}
                categories={categories}
              />
            )}

            {itemMeta?.can_be_contained && (
              <LinkedItemsList
                title={text("container_title")}
                prompt={text("contained_prompt", { "פריט": itemName })}
                containerMode
                containerFor={item?.id}
                allowNestedContents
                originalItemName={itemName}
                maxItems={1}
                items={containerItems}
                setItems={(fnOrVal) => setContainerItems((prev) => {
                  const next = typeof fnOrVal === "function" ? fnOrVal(prev) : fnOrVal;
                  return next.slice(0, 1); // at most one container
                })}
                categories={categories}
              />
            )}

            {itemMeta?.can_have_nearby && (
              <LinkedItemsList
                title={text("nearby_title")}
                prompt={text("nearby_prompt", { "פריט": containerItems[0]?.value?.item_name || itemName })}
                items={nearbyItems}
                setItems={setNearbyItems}
                categories={categories}
              />
            )}

            <PhotoPicker photos={photos} setPhotos={setPhotos} />
            <div className="q-block">
              <label>{text("free_text_label")}</label>
              <textarea value={freeText} onChange={(e) => setFreeText(e.target.value)} placeholder="פרטים נוספים שיכולים לעזור לזהות את הפריט..." />
            </div>
            {showErrors && linkedMissing && <p className="err-text">ענית "כן" — יש לבחור את הפריט, או לסמן "לא".</p>}
            {showErrors && contentsTooFew && <p className="err-text">יש להזין לפחות {MIN_CONTENTS} פריטים שהיו בתוך ה{itemName}.</p>}
          </div>
      </div>
            <div className="form-actions">
              <button className="btn btn-pr btn-lg" onClick={() => tryNext(step1Incomplete, 2)}>הבא</button>
              <button className="btn btn-lg" onClick={() => goTo(0)}>חזור</button>
            </div>
      </div>

      <div style={{ display: step === 2 ? undefined : "none" }}>
      <div className="card">
          <div className="card-h">מתי ואיפה</div>
          <div className="card-b">
            {shownUniversal.map((attr, i) => (
              <QuestionBlock key={attr.id} attr={attr} answered={isAnswered(attr, answers[attr.id])}>
                <div className="q-label"><span className="q-num">{i + 1}</span>{attr.name}{attr.required && <span style={{ color: "#b91c1c" }}> *</span>}</div>
                <AttributeField attr={attr} value={answers[attr.id]} onChange={setAnswer} allAnswers={answers} onAnswer={setAnswer} />
              </QuestionBlock>
            ))}
          </div>
      </div>
            <div className="form-actions">
              <button className="btn btn-pr btn-lg" onClick={() => tryNext(step2Incomplete, 3)}>הבא</button>
              <button className="btn btn-lg" onClick={() => goTo(1)}>חזור</button>
            </div>
      </div>

      <div style={{ display: step === 3 ? undefined : "none" }}>
          {SHOW_SUMMARY && (
          <div className="card">
            <div className="card-h">סיכום הדיווח</div>
            <div className="card-b">
              <div className="sum-row"><span className="sum-k">סוג</span><span>{type === "lost" ? "אבדה" : "מציאה"}</span></div>
              {itemMeta?.multi_unit && unitExtra && <div className="sum-row"><span className="sum-k">כמות</span><span>{unitExtra}</span></div>}
              {multiUnit && <div className="sum-row"><span className="sum-k">כמות</span><span>{unitCount} (כל אחת תדווח בנפרד)</span></div>}
              {shownItems(answers).map((attr) => answers[attr.id] && (
                <div className="sum-row" key={attr.id}>
                  <span className="sum-k">{attr.name}</span>
                  <span>
                    {answers[attr.id].isOther
                      ? answers[attr.id].free_text
                      : answers[attr.id].value_ids
                        ? attr.values
                            .filter((v) => answers[attr.id].value_ids.includes(v.id))
                            .map((v) => (detailText(answers[attr.id].details?.[v.id]) ? `${v.value} (${detailText(answers[attr.id].details[v.id])})` : v.value))
                            .join(", ")
                        : attr.values?.find((v) => v.id === answers[attr.id].value_id)?.value || formatAnswerValue(attr.input_type === "date" ? "תאריך" : attr.name, answers[attr.id].free_text)}
                  </span>
                </div>
              ))}
              {[...activeFollowups(shownItems(answers), answers), ...activeFollowups(shownUniversal, answers)].map((fu) => answers[fu.id] && (
                <div className="sum-row" key={fu.id}>
                  <span className="sum-k">↳ {fu.name}</span>
                  <span>
                    {answers[fu.id].isOther
                      ? answers[fu.id].free_text
                      : [...(answers[fu.id].value_ids || []), answers[fu.id].value_id].filter((x) => x != null).length
                        ? fu.values.filter((v) => (answers[fu.id].value_ids || [answers[fu.id].value_id]).includes(v.id)).map((v) => v.value).join(", ")
                        : formatAnswerValue(fu.input_type === "date" ? "תאריך" : fu.name, answers[fu.id].free_text)}
                  </span>
                </div>
              ))}
              {shownUniversal.map((attr) => answers[attr.id] && (
                <div className="sum-row" key={attr.id}>
                  <span className="sum-k">{attr.name}</span>
                  <span>{attr.values?.find((v) => v.id === answers[attr.id].value_id)?.value || formatAnswerValue(attr.input_type === "date" ? "תאריך" : attr.name, answers[attr.id].free_text)}</span>
                </div>
              ))}
              {freeText && <div className="sum-row"><span className="sum-k">{text("free_text_label")}</span><span>{freeText}</span></div>}
              {photos.length > 0 && <div className="sum-row"><span className="sum-k">תמונות</span><span>{photos.length}</span></div>}
              {contents.filter((c) => c.value).length > 0 && (
                <div className="sum-row"><span className="sum-k">תכולה שדווחה בנפרד</span><span>{contents.length} פריטים</span></div>
              )}
              {containerItems[0]?.value && (
                <div className="sum-row"><span className="sum-k">היה בתוך</span><span>דווח בנפרד</span></div>
              )}
              {nearbyItems.filter((n) => n.value).length > 0 && (
                <div className="sum-row"><span className="sum-k">פריטים סמוכים שדווחו</span><span>{nearbyItems.length} פריטים</span></div>
              )}
            </div>
          </div>
          )}

          <div className="card">
            <div className="card-h">פרטים אישיים</div>
            <div className="card-b">
              {contactFields.map((field) => {
                const value = field.column_name ? contact[field.column_name] : contactExtra[field.id] || "";
                const set = (v) => (field.column_name ? setContact({ ...contact, [field.column_name]: v }) : setContactExtra({ ...contactExtra, [field.id]: v }));
                const problem = showErrors && contactProblem(field, value);
                return (
                  <div key={field.id} style={{ marginBottom: 10 }}>
                    <label>{field.label}{field.required && <span style={{ color: "#b91c1c" }}> *</span>}</label>
                    <input
                      type={field.field_type}
                      dir={field.field_type === "text" ? undefined : "ltr"}
                      inputMode={field.field_type === "tel" ? "tel" : undefined}
                      placeholder={field.field_type === "tel" ? "050-1234567" : undefined}
                      className={problem ? "input-err" : undefined}
                      value={value}
                      onChange={(e) => set(e.target.value)}
                    />
                    {problem && <div className="q-err-msg">{problem}</div>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="form-actions">
            <button
              className="btn btn-pr btn-lg"
              disabled={step1Incomplete || step2Incomplete || (itemMeta?.is_other_placeholder && !otherItemText.trim())}
              onClick={() => {
                const bad = contactFields.some((fl) => contactProblem(fl, fl.column_name ? contact[fl.column_name] : contactExtra[fl.id]));
                if (!bad) return submit();
                setShowErrors(true);
                setTimeout(() => document.querySelector(".input-err")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
              }}
            >
              שליחת הדיווח
            </button>
            <button className="btn btn-lg" onClick={() => goTo(2)}>חזור</button>
          </div>
      </div>
    </div>
    </ShowErrors.Provider>
    </UiTexts.Provider>
  );
}
