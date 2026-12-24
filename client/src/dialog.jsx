// The site's own pop-ups: a small centered box over a blurred page. Each call resolves when it closes:
//   ask("האם אתה בטוח...?", { note })            -> true / false
//   askFor("פריט חדש", { placeholder, choices }) -> { text, choice } / null when cancelled
//   tell("הודעה")
import { useEffect, useRef, useState } from "react";

let show = null;
const open = (box) => new Promise((resolve) => show?.({ ...box, resolve, id: Math.random() }));
export const ask = (title, options = {}) => open({ kind: "ask", title, ...options });
export const askFor = (title, options = {}) => open({ kind: "input", title, ...options });
export const tell = (title) => open({ kind: "tell", title });
// before something that was typed is thrown away
export const askCancel = () => ask("האם לבטל? מה שהקלדת לא יישמר.", { no: "לא" });

export function DialogHost() {
  const [boxes, setBoxes] = useState([]);
  useEffect(() => {
    show = (box) => setBoxes((all) => [...all, box]);
    return () => { show = null; };
  }, []);
  const close = (box, answer) => { setBoxes((all) => all.filter((b) => b !== box)); box.resolve(answer); };
  return boxes.map((box, i) => <Box key={box.id} box={box} top={i === boxes.length - 1} close={(answer) => close(box, answer)} />);
}

function Box({ box, close, top }) {
  const [text, setText] = useState(box.initial || "");
  const [choice, setChoice] = useState(box.choices?.[0]?.id ?? null);
  const first = useRef(null);
  useEffect(() => { if (top) first.current?.focus(); }, [top]);
  const isInput = box.kind === "input";
  const ready = !isInput || box.noText || !!text.trim();

  async function cancel() {
    if (isInput && text.trim() && text !== (box.initial || "") && !(await askCancel())) return;
    close(isInput ? null : false);
  }
  const submit = () => { if (ready) close(isInput ? { text: text.trim(), choice } : true); };

  return (
    <div className="dlg-back" onPointerDown={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <form
        className="dlg" role="dialog" aria-modal="true" aria-label={box.title}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}
      >
        <h2>{box.title}</h2>
        {box.note && <div className="muted">{box.note}</div>}
        {isInput && !box.noText && <input ref={first} type="text" value={text} placeholder={box.placeholder} aria-label={box.placeholder || box.title} onChange={(e) => setText(e.target.value)} />}
        {box.choices?.length > 1 && (
          <select ref={box.noText ? first : undefined} value={choice ?? ""} aria-label={box.choiceLabel} onChange={(e) => setChoice(box.choices.find((c) => String(c.id) === e.target.value).id)}>
            {box.choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <div className="dlg-row">
          <button ref={isInput ? undefined : first} type="submit" className="btn btn-pr" disabled={!ready}>{box.yes || (isInput ? "שמירה" : box.kind === "tell" ? "הבנתי" : "כן")}</button>
          {box.kind !== "tell" && <button type="button" className="btn" onClick={cancel}>{box.no || "ביטול"}</button>}
        </div>
      </form>
    </div>
  );
}
