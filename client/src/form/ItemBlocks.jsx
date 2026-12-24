// The parts of the report form about other items: what the item was inside, what was inside it, and
// what was next to it. Every other item is an "entry":
//   null | { draft } (typed, not picked yet) | { id?, name, meta?, attrs, answers, loading? }
// (no id = in the reporter's own words). Setters take a function, because an entry's questions
// arrive a moment after it was picked.
import { useContext, useEffect, useState } from "react";
import { api } from "../api";
import { useText } from "../uiTexts";
import { Questions, ShowErrors, Star, answersFor, questionsMissing } from "./questions";

const MAX_LAYERS = 3; // a wallet in a bag in a suitcase
const MAX_INSIDE = 5; // items in the same bag, the reported one included

const picked = (e) => !!e?.name;
const filled = (list) => list.filter(picked);

// Finding an item: by typing (its name or another name of it), or by category.
// free: also accept what was typed as it is, for an item that isn't in the list
export function ItemPicker({ categories, label, hint, required = true, free = false, entry, onPick, onDraft, autoFocus }) {
  const text = useText();
  const showErrors = useContext(ShowErrors);
  const [byCategory, setByCategory] = useState(false);
  const [found, setFound] = useState({ q: "", items: [] }); // the results, and what they are for
  const query = entry?.draft || "";
  const q = query.trim();

  useEffect(() => {
    if (!q) return;
    let late = false;
    const t = setTimeout(() => api.searchItems(q).then((items) => !late && setFound({ q, items })).catch(() => !late && setFound({ q, items: [] })), 250);
    return () => { late = true; clearTimeout(t); };
  }, [q]);

  const missing = showErrors && !picked(entry) && (required || q);
  return (
    <div className={"q-block" + (missing ? " q-err" : "")}>
      <div className="q-label">{label}{required ? <Star /> : !picked(entry) && <span className="muted"> (לא חובה)</span>}</div>
      {picked(entry) ? (
        <div className="picked">
          <span className="pickname">{entry.name}</span>
          <button type="button" className="btn btn-sm" onClick={() => { setByCategory(false); onPick(null); }}>שינוי</button>
        </div>
      ) : byCategory ? (
        <CategoryPicker categories={categories} onPick={onPick} onBack={() => setByCategory(false)} />
      ) : (
        <>
          {hint && <div className="fhint">{hint}</div>}
          <input type="text" value={query} placeholder="התחילו להקליד..." aria-label={label} autoFocus={autoFocus} onChange={(e) => onDraft(e.target.value)} />
          {q && found.q !== q && <div className="loading"><span className="spinner" /> מחפש...</div>}
          {q && found.q === q && (
            <>
              <div className="opts sugg">
                {free && !found.items.some((it) => it.name === q) && <button type="button" className="opt-btn" onClick={() => onPick({ name: q })}>{q} <span className="muted">(כמו שכתבתי)</span></button>}
                {found.items.map((it) => (
                  <button type="button" key={it.id} className="opt-btn" onClick={() => onPick(it)}>{it.name}{it.alias && <span className="muted"> ({it.alias})</span>}</button>
                ))}
              </div>
              {!found.items.length && !free && <p className="muted">{text("not_found")}</p>}
              {!found.items.length && !free && <button type="button" className="link-btn" onClick={() => { onDraft(""); setByCategory(true); }}>בחירה לפי קטגוריה</button>}
            </>
          )}
        </>
      )}
      {missing && <div className="q-err-msg">{q ? "יש ללחוץ על אחד הפריטים שמופיעים מתחת" + (required ? "" : ", או למחוק את מה שנכתב") : "יש לבחור פריט"}</div>}
    </div>
  );
}

function CategoryPicker({ categories, onPick, onBack }) {
  const [mainId, setMainId] = useState(null);
  const [subId, setSubId] = useState(null);
  const [items, setItems] = useState([]);
  const subs = categories.find((m) => m.id === mainId)?.subs || [];
  const sub = subs.length === 1 ? subs[0].id : subId; // nothing to choose when there is just one
  useEffect(() => {
    setItems([]);
    if (sub) api.getItems(sub).then(setItems);
  }, [sub]);
  return (
    <div className="by-category">
      <select aria-label="קטגוריה" value={mainId || ""} onChange={(e) => { setMainId(Number(e.target.value) || null); setSubId(null); }}>
        <option value="">בחירת קטגוריה…</option>
        {categories.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      {subs.length > 1 && (
        <select aria-label="תת קטגוריה" value={subId || ""} onChange={(e) => setSubId(Number(e.target.value) || null)}>
          <option value="">בחירת תת קטגוריה…</option>
          {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {items.length > 0 && (
        <select aria-label="פריט" value="" onChange={(e) => onPick(items.find((it) => it.id === Number(e.target.value)))}>
          <option value="">בחירת פריט…</option>
          {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
        </select>
      )}
      <button type="button" className="link-btn" onClick={onBack}>חזרה לחיפוש</button>
    </div>
  );
}

export function YesNo({ label, value, onChange }) {
  const missing = useContext(ShowErrors) && value == null;
  return (
    <div className={"q-block" + (missing ? " q-err" : "")}>
      <div className="q-label">{label}<Star /></div>
      <div className="opts choice">
        <button type="button" className={"opt-btn" + (value === true ? " sel" : "")} onClick={() => onChange(true)}>כן</button>
        <button type="button" className={"opt-btn" + (value === false ? " sel" : "")} onClick={() => onChange(false)}>לא</button>
      </div>
      {missing && <div className="q-err-msg">יש לבחור תשובה</div>}
    </div>
  );
}

export const DescPanel = ({ title, children }) => <div className="desc-panel"><div className="desc-panel-h">{title}</div>{children}</div>;

// picks an item into an entry, then loads its settings and questions. set takes a function
function pickInto(set, item) {
  if (!item) return set(() => null);
  set(() => ({ id: item.id, name: item.name, attrs: [], answers: {}, loading: !!item.id }));
  if (!item.id) return;
  const done = (more) => set((e) => (e?.id === item.id ? { ...e, ...more, loading: false } : e));
  Promise.all([api.getItem(item.id), api.getItemAttributes(item.id)]).then(([meta, attrs]) => done({ meta, attrs })).catch(() => done({}));
}

// One entry: finding the item and, when describe, its questions
function Entry({ entry, set, describe, ...picker }) {
  return (
    <>
      <ItemPicker {...picker} entry={entry} onPick={(item) => pickInto(set, item)} onDraft={(draft) => set(() => ({ draft }))} />
      {describe && entry?.attrs?.length > 0 && (
        <DescPanel title={`תיאור: ${entry.name}`}>
          <Questions attrs={entry.attrs} answers={entry.answers} onAnswer={(a) => set((e) => ({ ...e, answers: { ...e.answers, [a.attribute_id]: a } }))} />
        </DescPanel>
      )}
    </>
  );
}

// Several items, one after the other: the next picker shows up once the last one was filled
function EntryList({ entries, setEntries, max, label, describe, ...picker }) {
  const rows = entries.length < max && (!entries.length || picked(entries[entries.length - 1])) ? [...entries, null] : entries;
  const setAt = (i) => (change) => setEntries((all) => { const next = [...all]; next[i] = change(all[i] ?? null); return next; });
  return rows.map((entry, i) => <Entry key={i} {...picker} entry={entry} set={setAt(i)} label={label(i)} required={i === 0} describe={picked(entry) && describe(entry)} />);
}

const entryMissing = (e, describe) => !!e && (picked(e) ? !!e.loading || (describe && questionsMissing(e.attrs, e.answers)) : !!e.draft?.trim());
const entryValue = (e, describe) => (e.id ? { item_id: e.id, item_answers: describe ? answersFor(e.attrs, e.answers) : [] } : { item_text: e.name });
const listMissing = (entries, describe) => !picked(entries[0]) || entries.some((e) => entryMissing(e, describe(e)));

// ---- what was inside it / what was next to it: { yes, entries } ----
export const EMPTY_LIST = { yes: null, entries: [] };
// contents are described one by one only when there are a few of them (upTo)
const describer = (list, upTo) => () => filled(list.entries).length <= upTo;

export const listState = (list, max, upTo = Infinity) => ({
  missing: list.yes == null || (list.yes && listMissing(list.entries, describer(list, upTo))),
  value: list.yes ? filled(list.entries).slice(0, max).map((e) => entryValue(e, describer(list, upTo)(e))) : [],
});

export function ListBlock({ list, setList, prompt, title, max, upTo = Infinity, note, categories }) {
  return (
    <>
      <YesNo label={prompt} value={list.yes} onChange={(yes) => setList((l) => ({ ...l, yes }))} />
      {list.yes && (
        <div className="form-sub">
          <div className="fhint">אפשר לרשום עד {max} פריטים. {note}</div>
          <EntryList categories={categories} entries={list.entries} setEntries={(change) => setList((l) => ({ ...l, entries: change(l.entries) }))} max={max} label={title} describe={describer(list, upTo)} />
        </div>
      )}
    </>
  );
}

// ---- what it was inside: { layers: [{ yes, entry }], others: { yes, entries } } ----
export const EMPTY_INSIDE = { layers: [], others: EMPTY_LIST };

// the layers to show: each one that may itself be inside something leads to the next
function layersOf(inside, item) {
  const out = [];
  for (let i = 0, meta = item; i < MAX_LAYERS && meta?.can_be_contained; i++) {
    const layer = inside.layers[i] || { yes: null, entry: null };
    out.push({ ...layer, of: meta });
    meta = layer.yes && picked(layer.entry) ? layer.entry.meta : null;
  }
  return out;
}

export function insideState(inside, item, detailIds) {
  const layers = layersOf(inside, item);
  const boxes = layers.filter((l) => l.yes && picked(l.entry));
  const describe = (e) => detailIds.includes(e?.id);
  const others = boxes.length ? inside.others : null;
  return {
    missing: layers.some((l) => l.yes == null || (l.yes && (!picked(l.entry) || entryMissing(l.entry, true))))
      || (!!others && (others.yes == null || (others.yes && listMissing(others.entries, describe)))),
    // from the outermost in: each box holds the previous one, the first also the other items
    value: boxes.reduceRight((outer, l, i) => ({
      ...entryValue(l.entry, true), container: outer,
      contents: i === 0 && others.yes ? filled(others.entries).slice(0, MAX_INSIDE - 1).map((e) => entryValue(e, describe(e))) : [],
    }), null),
  };
}

export function InsideBlock({ inside, setInside, item, detailIds, categories }) {
  const text = useText();
  const layers = layersOf(inside, item);
  const boxes = layers.filter((l) => l.yes && picked(l.entry));
  const setLayer = (i, change) => setInside((s) => {
    const next = [...s.layers];
    next[i] = change(s.layers[i] || { yes: null, entry: null });
    return { ...s, layers: next };
  });
  const setOthers = (change) => setInside((s) => ({ ...s, others: change(s.others) }));
  const box = boxes[0]?.entry.name;
  return (
    <>
      {layers.map((l, i) => (
        <div key={i}>
          <YesNo label={text(i ? "contained_more_prompt" : "contained_prompt", { פריט: l.of.name })} value={l.yes} onChange={(yes) => setLayer(i, (x) => ({ ...x, yes }))} />
          {l.yes && (
            <div className="form-sub">
              <Entry categories={categories} label={text("container_title", { פריט: l.of.name })} describe entry={l.entry} set={(change) => setLayer(i, (x) => ({ ...x, entry: change(x.entry) }))} />
            </div>
          )}
        </div>
      ))}
      {box && (
        <>
          <YesNo label={text("more_contents_prompt", { פריט: box })} value={inside.others.yes} onChange={(yes) => setOthers((o) => ({ ...o, yes }))} />
          {inside.others.yes && (
            <div className="form-sub">
              <div className="fhint">{text("more_contents_hint", { פריט: item.name })}</div>
              <div className="picked"><span className="pickname">1. {item.name}</span><span className="muted">הפריט שדיווחת עליו</span></div>
              <EntryList
                free categories={categories} entries={inside.others.entries} max={MAX_INSIDE - 1} setEntries={(change) => setOthers((o) => ({ ...o, entries: change(o.entries) }))}
                label={(i) => text("more_contents_item", { מספר: i + 2, פריט: box })} describe={(e) => detailIds.includes(e?.id)}
              />
            </div>
          )}
          <div className="infonote">{text("inside_note", { פריט: boxes[boxes.length - 1].entry.name })}</div>
        </>
      )}
    </>
  );
}
