// Everything about one item: its name and category on top, then four numbered parts
import { useEffect, useState } from "react";
import { api } from "../api";
import { askFor, tell } from "../dialog";
import { makeText } from "../uiTexts";
import { CopyQuestions, QuestionList } from "./QuestionEditor";
import { Check, Chevron, InlineEdit, PlusButton, SavedField, usePointerSort } from "./ui";

export function Section({ num, title, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="adm-sec">
      <button type="button" className="adm-sechead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="adm-num">{num}</span>
        <span className="adm-sectitle">{title}</span>
        <Chevron open={open} />
      </button>
      {open && <div className="adm-secbody">{children}</div>}
    </div>
  );
}

// "קטגוריה / תת קטגוריה", without repeating a sub-category that is named like its category
export const placeName = (main, sub) => (main === sub ? main : `${main} / ${sub}`);

export function ItemPage({ item, items, categories, questions, texts, onChange, onQuestions, reload, onSelect }) {
  const [naming, setNaming] = useState(false);
  useEffect(() => setNaming(false), [item.id]);
  const t = makeText(texts);

  async function setFlags(flags) {
    onChange({ ...item, ...flags });
    try { onChange({ ...item, ...(await api.adminSetItemFlags(item.id, flags)) }); }
    catch { onChange(item); tell("השמירה נכשלה, נסו שוב."); }
  }
  async function rename(name) {
    try { await api.adminRenameItem(item.id, name); } catch { await tell("השמירה נכשלה, נסו שוב."); return false; }
    onChange({ ...item, name });
    setNaming(false);
  }
  async function move() {
    const places = categories.flatMap((m) => m.subs.map((s) => ({ id: s.id, name: placeName(m.name, s.name) })));
    const r = await askFor(`העברת "${item.name}" לקטגוריה אחרת`, {
      noText: true, choiceLabel: "קטגוריה", yes: "העברה",
      choices: [places.find((p) => p.id === item.sub_id), ...places.filter((p) => p.id !== item.sub_id)].filter(Boolean),
    });
    if (!r || r.choice === item.sub_id) return;
    try { await api.adminMoveItemCategory(item.id, r.choice); } catch { return tell("ההעברה נכשלה, נסו שוב."); }
    reload();
  }
  async function addUnder() {
    const r = await askFor(`תת קטגוריה חדשה ב${item.name}`, { placeholder: "שם תת הקטגוריה", note: "היא מתחילה עם אותן שאלות והגדרות, ואפשר לשנות אותן." });
    if (!r) return;
    try {
      const { id } = await api.adminCreateItem({ parent_item_id: item.id, name: r.text });
      await reload();
      onSelect(id);
    } catch { tell("השמירה נכשלה, נסו שוב."); }
  }

  const parents = [];
  for (let up = items.find((it) => it.id === item.parent_item_id); up && !parents.includes(up); up = items.find((it) => it.id === up.parent_item_id)) parents.unshift(up);

  const max = item.max_units || 5;
  const extras = item.units_extras || [];
  const more = (n) => `יותר מ-${n}`;
  const moreNow = extras.find((x) => /^יותר מ[\s-]*\d+$/.test(x)) || more(max); // also when written a little differently
  const UNKNOWN = "לא ידוע";
  const setExtra = (text, on) => setFlags({ units_extras: on ? [moreNow, UNKNOWN, ...extras].filter((x, i, all) => all.indexOf(x) === i && (extras.includes(x) || x === text)) : extras.filter((x) => x !== text) });
  return (
    <>
      <div className="adm-itemhead">
        <div>
          <button type="button" className="crumb" title="לחיצה להעברה לקטגוריה אחרת" onClick={move}>
            {[placeName(item.main_name, item.sub_name), ...parents.map((p) => p.name)].join(" / ")}
          </button>
          <h1>
            {naming
              ? <InlineEdit initial={item.name} width={280} className="title" onCancel={() => setNaming(false)} onSave={rename} />
              : <button type="button" className="title-btn" title="לחיצה לשינוי השם" onClick={() => setNaming(true)}>{item.name} <span aria-hidden="true">✎</span></button>}
          </h1>
        </div>
        <button type="button" className="btn" onClick={addUnder}>+ הוספת תת קטגוריה</button>
      </div>

      <Section num={1} title="שמות נוספים"><Aliases key={item.id} item={item} onChange={onChange} /></Section>

      <Section num={2} title="מכיל, מוכל, סמוך">
        <div className={"opt-box" + (item.can_be_contained ? " on" : "")}>
          <Check checked={item.can_be_contained} onChange={(v) => setFlags({ can_be_contained: v })}>{t("contained_prompt", { פריט: item.name })}</Check>
        </div>
        <div className={"opt-box" + (item.can_contain_items ? " on" : "")}>
          <Check checked={item.can_contain_items} onChange={(v) => setFlags({ can_contain_items: v })}>{t("contents_prompt", { פריט: item.name })}</Check>
          {item.can_contain_items && <UpTo value={item.contents_max} onSave={(n) => setFlags({ contents_max: n })} />}
        </div>
        <div className={"opt-box" + (item.can_have_nearby ? " on" : "")}>
          <Check checked={item.can_have_nearby} onChange={(v) => setFlags({ can_have_nearby: v })}>{t("nearby_prompt", { פריט: item.name })}</Check>
          {item.can_have_nearby && <UpTo value={item.nearby_max} onSave={(n) => setFlags({ nearby_max: n })} />}
        </div>
      </Section>

      <Section num={3} title="כמות">
        <div className={"opt-box" + (item.multi_unit ? " on" : "")}>
          <Check
            checked={item.multi_unit}
            onChange={(on) => setFlags(on && !item.units_prompt ? { multi_unit: true, max_units: max, units_prompt: "כמה היו?", units_extras: extras.length ? extras : [more(max), UNKNOWN] } : { multi_unit: on })}
          >אפשר לדווח על כמה יחידות</Check>
          {item.multi_unit && (
            <>
              <div className="fld-row">
                <div className="fld num">
                  <label>עד כמה יחידות</label>
                  <SavedField type="number" min={2} max={20} value={max} aria-label="עד כמה יחידות" onSave={(n) => {
                    const next = Math.max(2, Math.min(20, n));
                    setFlags({ max_units: next, units_extras: extras.map((x) => (x === moreNow ? more(next) : x)) });
                  }} />
                </div>
                <div className="fld" style={{ flex: "1 1 280px" }}><label>השאלה למדווח</label><SavedField value={item.units_prompt || ""} placeholder="כמה היו?" onSave={(units_prompt) => setFlags({ units_prompt })} /></div>
              </div>
              {item.units_hint && <div className="fld"><label>הערה כשבוחרים יותר מאחד</label><SavedField allowEmpty value={item.units_hint} onSave={(units_hint) => setFlags({ units_hint })} /></div>}
              <div className="check-row">
                <span className="lbl">לאפשר את הבחירות הבאות:</span>
                {[...new Set([moreNow, UNKNOWN, ...extras])].map((x) => <Check key={x} checked={extras.includes(x)} onChange={(on) => setExtra(x, on)}>{x}</Check>)}
              </div>
            </>
          )}
        </div>
      </Section>

      <Section num={4} title="מאפייני הפריט" defaultOpen>
        {questions ? (
          <QuestionList
            key={item.id} title="שאלות לתיאור הפריט" questions={questions} itemId={item.id} items={items} onReload={onQuestions}
            addQuestion={async (name) => (await api.adminCreateAttribute({ name, input_type: "single", item_id: item.id })).id}
          />
        ) : <div className="loading"><span className="spinner" /> טוען שאלות...</div>}
        <CopyQuestions item={item} items={items} onDone={onQuestions} />
        <div className={"opt-box" + (item.ask_id ? " on" : "")}>
          <Check checked={item.ask_id} onChange={(v) => setFlags({ ask_id: v })}>לשאול "{t("id_prompt", { פריט: item.name })}"</Check>
        </div>
      </Section>
    </>
  );
}

const UpTo = ({ value, onSave }) => (
  <div className="fld num wide"><label>עד כמה פריטים המדווח יכול לרשום</label><SavedField type="number" min={1} max={20} value={value} onSave={(n) => onSave(Math.max(1, Math.min(20, n)))} /></div>
);

// other names and spellings the form's search finds the item by
function Aliases({ item, onChange }) {
  const [editing, setEditing] = useState(null); // index, or "new"
  const names = item.aliases || [];
  const rows = names.map((name, i) => ({ id: i + 1, name }));
  async function save(next) {
    onChange({ ...item, aliases: next });
    try { onChange({ ...item, aliases: (await api.adminSetItemAliases(item.id, next)).aliases }); }
    catch { onChange(item); tell("השמירה נכשלה, נסו שוב."); }
    setEditing(null);
  }
  const { shown, startDrag, dragId, moved } = usePointerSort(rows, "aliases", (next) => save(next.map((r) => r.name)));
  return (
    <div className="answers">
      {shown.map((r) => editing === r.id ? (
        <InlineEdit key={r.id} initial={r.name} onCancel={() => setEditing(null)} onSave={(text) => save(names.map((n, i) => (i + 1 === r.id ? text : n)))} />
      ) : (
        <span key={r.id} className={"achip drag" + (dragId === r.id ? " dragging" : "")} data-sort-group="aliases" data-sort-id={r.id} title="לעריכה לוחצים, לשינוי הסדר גוררים" onPointerDown={(e) => startDrag(e, r)}>
          <span className="atext" onClick={() => !moved() && setEditing(r.id)}>{r.name}</span>
          <button type="button" className="aic" aria-label={`עריכת ${r.name}`} title="עריכה" onClick={() => setEditing(r.id)}>✎</button>
          <button type="button" className="aic x" aria-label={`הסרת ${r.name}`} title="מחיקה" onClick={() => save(names.filter((_, i) => i + 1 !== r.id))}>×</button>
        </span>
      ))}
      {editing === "new"
        ? <InlineEdit placeholder="שם או כתיב חדש" onCancel={() => setEditing(null)} onSave={(text) => save([...names, text])} />
        : <PlusButton label="הוספת שם או כתיב חדש" onClick={() => setEditing("new")} />}
    </div>
  );
}
