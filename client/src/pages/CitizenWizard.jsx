import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ISRAELI_CITIES } from "../cities";
import { DescPanel, EMPTY_INSIDE, EMPTY_LIST, InsideBlock, ItemPicker, ListBlock, YesNo, insideState, listState } from "../form/ItemBlocks";
import { Questions, ShowErrors, Star, answersFor, questionsMissing } from "../form/questions";
import { withDefaults } from "../settings";
import { UiTexts, makeText, useText } from "../uiTexts";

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

// Israeli phone number: mobile/07x numbers have 10 digits, landlines (02/03/04/08/09) have 9.
// Spaces, dashes and a +972 prefix are accepted. Empty counts as valid (the field is optional).
function isValidPhone(text) {
  const digits = (text || "").replace(/[\s\-()]/g, "").replace(/^\+972/, "0");
  if (!digits) return true;
  if (/^0[57]\d{8}$/.test(digits)) return true;
  return /^0[23489]\d{7}$/.test(digits);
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

function ContactField({ field, value, onChange, showErrors }) {
  const problem = showErrors && contactProblem(field, value);
  const id = "contact-" + field.id;
  return (
    <div className="q-block">
      <label htmlFor={id}>{field.label}{field.required && <Star />}</label>
      {field.options?.length > 0 ? (
        <select id={id} className={problem ? "input-err" : undefined} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">בחירה מהרשימה…</option>
          {field.options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <input
          id={id} type={field.field_type} dir={field.field_type === "text" ? undefined : "ltr"} inputMode={field.field_type === "tel" ? "tel" : undefined}
          placeholder={field.field_type === "tel" ? "050-1234567" : undefined} className={problem ? "input-err" : undefined}
          value={value} onChange={(e) => onChange(e.target.value)}
        />
      )}
      {problem && <div className="q-err-msg">{problem}</div>}
    </div>
  );
}

const STEP_TEXTS = { // [name in the bar at the top, title of the step]
  item: ["step_item", "item_group"],
  details: ["step_details", "details_group"],
  where: ["step_where", "where_group"],
  contact: ["step_contact", "contact_group"],
};

// repMode: a rep filling the form for someone who phoned in — after sending, she lands on her
// search/matches screen with this report selected instead of the "sent" confirmation.
// preview: shown inside the admin screen (an iframe on /preview or /preview/<item id>) — starts on
// that item's questions, any step can be opened from the top, and nothing is ever sent.
export default function CitizenWizard({ repMode = false, preview = false }) {
  const navigate = useNavigate();
  const { itemId: previewItemId } = useParams();
  const [searchParams] = useSearchParams();
  const [stepId, setStepId] = useState(preview ? searchParams.get("step") : null); // null: the first one
  const [type, setType] = useState("lost");
  const [categories, setCategories] = useState([]);
  const [picked, setPicked] = useState(null); // the item: null | { draft } | { id, name }
  const [item, setItem] = useState(null); // its settings, a moment later
  const [itemAttrs, setItemAttrs] = useState([]);
  const [universalAttrs, setUniversalAttrs] = useState([]);
  const [answers, setAnswers] = useState({}); // attribute_id -> value (item + universal together)
  const [otherItemText, setOtherItemText] = useState(""); // mandatory when item.is_other_placeholder
  const [freeText, setFreeText] = useState(""); // "תיאור נוסף/הערה" — one combined field
  const [contact, setContact] = useState({ contact_name: "", contact_phone: "", contact_phone2: "", contact_email: "" });
  const [contactFields, setContactFields] = useState([]); // the "פרטי קשר" fields, as the admin set them up
  const [contactExtra, setContactExtra] = useState({}); // answers of admin-added contact fields: field id -> text
  const [photos, setPhotos] = useState([]);
  const [submitted, setSubmitted] = useState(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState(null); // under the buttons
  const [showErrors, setShowErrors] = useState(false);

  const [unitExtra, setUnitExtra] = useState(null); // a non-number "how many?" answer ("לא ידוע") — one description
  const [unitCount, setUnitCount] = useState(1); // multi-unit items: how many were lost/found together
  const [unitAnswers, setUnitAnswers] = useState([]); // answers maps for units 2..unitCount (unit 1 uses `answers`)
  const [identifying, setIdentifying] = useState({ yes: null, text: "" }); // was there anything identifying on it
  const [inside, setInside] = useState(EMPTY_INSIDE);
  const [contents, setContents] = useState(EMPTY_LIST);
  const [nearby, setNearby] = useState(EMPTY_LIST);

  // places the admin added to any city question, offered in every city field next to the national list
  const extraCities = [...universalAttrs, ...itemAttrs]
    .flatMap((a) => [a, ...(a.values || []).flatMap((v) => v.followups || [])])
    .filter((a) => a.is_city)
    .flatMap((a) => (a.values || []).map((v) => v.value));
  const [uiTexts, setUiTexts] = useState({}); // fixed wording the admin changed
  const [savedSettings, setSavedSettings] = useState({});
  const text = makeText(uiTexts);
  const settings = withDefaults(savedSettings);
  // without these the form still works, with the original wording and order
  useEffect(() => {
    api.getUiTexts().then(setUiTexts).catch(() => {});
    api.getSettings().then(setSavedSettings).catch(() => {});
  }, []);
  useEffect(() => {
    api.getCategories().then(setCategories);
    api.getUniversalAttributes().then(setUniversalAttrs);
    api.getContactFields().then(setContactFields);
  }, []);
  useEffect(() => {
    if (!preview || !previewItemId) return;
    api.getItem(previewItemId).then((it) => { setPicked({ id: it.id, name: it.name }); setStepId("details"); }).catch(() => {});
  }, [preview, previewItemId]);
  useEffect(() => {
    setItem(null);
    setItemAttrs([]);
    setContents(EMPTY_LIST);
    setNearby(EMPTY_LIST);
    setInside(EMPTY_INSIDE);
    setIdentifying({ yes: null, text: "" });
    setUnitCount(1);
    setUnitExtra(null);
    setUnitAnswers([]);
    setOtherItemText("");
    if (!picked?.id) return;
    let late = false;
    Promise.all([api.getItem(picked.id), api.getItemAttributes(picked.id)])
      .then(([meta, attrs]) => { if (!late) { setItem(meta); setItemAttrs(attrs); } })
      .catch(() => !late && setMessage("טעינת הפריט נכשלה, נסו לבחור אותו שוב."));
    return () => { late = true; };
  }, [picked?.id]);

  const itemName = picked?.name || "הפריט";
  const names = { פריט: itemName };
  const setAnswer = (a) => setAnswers((prev) => ({ ...prev, [a.attribute_id]: a }));
  const askUnits = !!item?.multi_unit && !!item.units_prompt;
  const units = askUnits ? [answers, ...Array.from({ length: unitCount - 1 }, (_, i) => unitAnswers[i] || {})] : [answers];
  const setUnitAnswer = (u) => (u === 0 ? setAnswer : (a) => setUnitAnswers((prev) => {
    const next = [...prev];
    next[u - 1] = { ...(next[u - 1] || {}), [a.attribute_id]: a };
    return next;
  }));
  const insideNow = insideState(inside, item, settings.inside_detail);
  const contentsNow = item?.can_contain_items ? listState(contents, item.contents_max, settings.describe_up_to) : { missing: false, value: [] };
  // what lay next to the item is asked only when the item wasn't inside something: after a "no", or when that isn't asked
  const askNearby = !!item?.can_have_nearby && (!item.can_be_contained || inside.layers[0]?.yes === false);
  const nearbyNow = askNearby ? listState(nearby, item.nearby_max) : { missing: false, value: [] };
  const contactValue = (f) => (f.column_name ? contact[f.column_name] : contactExtra[f.id]) || "";

  const steps = settings.group_order.flatMap((g) => (g === "item" ? ["item", "details"] : [g]));
  const step = Math.max(0, steps.indexOf(stepId));
  const last = step === steps.length - 1;
  const missing = {
    item: () => !item || (item.is_other_placeholder && !otherItemText.trim()),
    details: () => units.some((u) => questionsMissing(itemAttrs, u)) || insideNow.missing || contentsNow.missing || nearbyNow.missing
      || (!!item?.ask_id && (identifying.yes == null || (identifying.yes && !identifying.text.trim()))),
    where: () => questionsMissing(universalAttrs, answers),
    contact: () => contactFields.some((f) => contactProblem(f, contactValue(f))),
  };

  function goTo(next) {
    setShowErrors(false);
    setMessage(null);
    setStepId(steps[next]);
    window.scrollTo(0, 0);
  }

  // advance only when the current step is complete; otherwise frame the missing fields in red
  function next() {
    if (!missing[steps[step]]()) return last ? submit() : goTo(step + 1);
    setShowErrors(true);
    setTimeout(() => [...document.querySelectorAll(".q-err, .input-err")].find((el) => el.offsetParent)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  }

  async function submit() {
    if (preview) return setMessage("זו תצוגה מקדימה, הדיווח לא נשלח.");
    setSending(true);
    setMessage(null);
    try {
      const r = await api.createReport({
        type,
        item_id: item.id,
        free_text: freeText,
        other_item_text: item.is_other_placeholder ? otherItemText.trim() : null,
        ...contact,
        contact_values: contactExtra,
        item_answers: answersFor(itemAttrs, answers),
        units: units.slice(1).map((u) => answersFor(itemAttrs, u)),
        units_label: askUnits ? unitExtra : null,
        universal_answers: answersFor(universalAttrs, answers),
        id_text: item.ask_id && identifying.yes ? identifying.text.trim() : null,
        container: insideNow.value,
        contents: contentsNow.value,
        nearby: nearbyNow.value,
        photos: photos.map(({ mime, data }) => ({ mime, data })),
      });
      if (repMode) return navigate(`/rep?report=${r.id}&type=${type}`);
      setSubmitted(r.id);
    } catch {
      setMessage("השליחה נכשלה, נסו שוב בעוד רגע. מה שמילאתם נשמר כאן.");
    }
    setSending(false);
  }

  if (submitted) {
    return (
      <div className="page page-center">
        <div className="card">
          <div className="card-h">{text("done_title")}</div>
          <div className="card-b">
            <p>מספר דיווח: <b>#{submitted}</b></p>
            <p className="info-note">{text("done_text")}</p>
          </div>
        </div>
      </div>
    );
  }

  const kindQuestion = (
    <div className="q-block">
      <div className="q-label">{text("kind_question")}<Star /></div>
      <div className="opts choice">
        <button type="button" className={"opt-btn" + (type === "lost" ? " sel" : "")} onClick={() => setType("lost")}>{text("kind_lost")}</button>
        <button type="button" className={"opt-btn" + (type === "found" ? " sel" : "")} onClick={() => setType("found")}>{text("kind_found")}</button>
      </div>
    </div>
  );

  const blocks = {
    inside: () => <InsideBlock inside={inside} setInside={setInside} item={item} detailIds={settings.inside_detail} categories={categories} />,
    units: () => (
      <>
        {askUnits && (
          <div className="q-block">
            <div className="q-label">{item.units_prompt}<Star /></div>
            <div className="opts choice">
              {Array.from({ length: item.max_units || 5 }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" className={"opt-btn" + (unitCount === n && !unitExtra ? " sel" : "")} onClick={() => { setUnitCount(n); setUnitExtra(null); }}>{n}</button>
              ))}
              {(item.units_extras || []).map((label) => (
                <button key={label} type="button" className={"opt-btn" + (unitExtra === label ? " sel" : "")} onClick={() => { setUnitCount(1); setUnitExtra(unitExtra === label ? null : label); }}>{label}</button>
              ))}
            </div>
            {unitCount > 1 && <div className="infonote">{item.units_hint || text("units_note", names)}</div>}
          </div>
        )}
        {itemAttrs.length > 0 && units.map((unit, u) => (
          <DescPanel key={u} title={units.length > 1 ? `${itemName} ${u + 1}` : `תיאור: ${itemName}`}>
            <Questions attrs={itemAttrs} answers={unit} onAnswer={setUnitAnswer(u)} />
          </DescPanel>
        ))}
      </>
    ),
    id: () => item.ask_id && (
      <>
        <YesNo label={text("id_prompt", names)} value={identifying.yes} onChange={(yes) => setIdentifying((x) => ({ ...x, yes }))} />
        {identifying.yes && (
          <div className="form-sub">
            <div className={"q-block" + (showErrors && !identifying.text.trim() ? " q-err" : "")}>
              <div className="q-label">{text("id_text")}<Star /></div>
              <input type="text" aria-label={text("id_text")} value={identifying.text} onChange={(e) => setIdentifying({ yes: true, text: e.target.value })} />
              {showErrors && !identifying.text.trim() && <div className="q-err-msg">שדה חובה</div>}
            </div>
          </div>
        )}
      </>
    ),
    contains: () => item.can_contain_items && (
      <ListBlock
        list={contents} setList={setContents} categories={categories} max={item.contents_max} upTo={settings.describe_up_to}
        prompt={text("contents_prompt", names)} title={(i) => text("contents_title", { ...names, מספר: i + 1 })}
        note={settings.describe_up_to ? `אם יש עד ${settings.describe_up_to} פריטים, נבקש לתאר כל אחד מהם.` : ""}
      />
    ),
    near: () => askNearby && (
      <ListBlock
        list={nearby} setList={setNearby} categories={categories} max={item.nearby_max}
        prompt={text("nearby_prompt", names)} title={(i) => text("nearby_title", { ...names, מספר: i + 1 })}
      />
    ),
  };

  const content = {
    item: () => (
      <>
        <ItemPicker
          categories={categories} label={text("item_question")} hint={text("item_hint")} entry={picked}
          onPick={(it) => setPicked(it && { id: it.id, name: it.name })} onDraft={(draft) => setPicked({ draft })}
          autoFocus={window.self === window.top} /* not inside the admin's preview frame: it would scroll the admin page */
        />
        {item?.is_other_placeholder && (
          <div className="q-block">
            <label htmlFor="other-item">{text("other_item_prompt", { "איבדת/מצאת": type === "lost" ? "איבדת" : "מצאת" })}<Star /></label>
            <input id="other-item" type="text" className={showErrors && !otherItemText.trim() ? "input-err" : undefined} value={otherItemText} placeholder="לפרט מה הפריט..." onChange={(e) => setOtherItemText(e.target.value)} />
          </div>
        )}
      </>
    ),
    details: () => (
      <>
        {!item && <p className="muted">קודם בוחרים פריט.</p>}
        {item && settings.block_order.map((key) => <div key={key} className="form-block">{blocks[key]()}</div>)}
        <PhotoPicker photos={photos} setPhotos={setPhotos} />
        <div className="q-block">
          <label htmlFor="free-text">{text("free_text_label")}</label>
          <textarea id="free-text" value={freeText} onChange={(e) => setFreeText(e.target.value)} placeholder="פרטים נוספים שיכולים לעזור לזהות את הפריט..." />
        </div>
      </>
    ),
    where: () => <Questions attrs={universalAttrs} answers={answers} onAnswer={setAnswer} />,
    contact: () => contactFields.map((f) => (
      <ContactField
        key={f.id} field={f} value={contactValue(f)} showErrors={showErrors}
        onChange={(v) => (f.column_name ? setContact((c) => ({ ...c, [f.column_name]: v })) : setContactExtra((c) => ({ ...c, [f.id]: v })))}
      />
    )),
  };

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
      {!repMode && <h1 className="form-title">{text("form_title")}</h1>}
      <div className="progress-wrap">
        {steps.map((s, i) => (
          <div
            className={"step-label" + (i === step ? " cur" : "") + (i < step ? " ok" : "") + (preview || i < step ? " can-jump" : "")}
            key={s}
            onClick={() => { if (preview || i < step) goTo(i); }}
          >
            <div className={"step-dot" + (i < step ? " done" : i === step ? " act" : "")}>{i < step ? "✓" : i + 1}</div>
            <span>{text(STEP_TEXTS[s][0])}</span>
          </div>
        ))}
      </div>

      {/* the other steps stay in place, hidden, so what was typed in them is kept */}
      {steps.map((s, i) => (
        <div className="card" key={s} style={{ display: i === step ? undefined : "none" }}>
          <div className="card-h">{text(STEP_TEXTS[s][1])}</div>
          <div className="card-b">
            {i === 0 && kindQuestion}
            {content[s]()}
          </div>
        </div>
      ))}
      {message && <p className="err-text" role="alert">{message}</p>}
      <div className="form-actions">
        <button className="btn btn-pr btn-lg" disabled={sending} onClick={next}>{last ? (sending ? "שולח..." : text("submit")) : text("next")}</button>
        {step > 0 && <button className="btn btn-lg" disabled={sending} onClick={() => goTo(step - 1)}>{text("back")}</button>}
      </div>
    </div>
    </ShowErrors.Provider>
    </UiTexts.Provider>
  );
}
