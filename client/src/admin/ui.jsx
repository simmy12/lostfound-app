// Small building blocks shared by the admin screens
import { useEffect, useRef, useState } from "react";
import { askCancel } from "../dialog";

export function TrashIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
    </svg>
  );
}
export const PlusButton = ({ label, onClick }) => <button type="button" className="plus-btn" title={label} aria-label={label} onClick={onClick}>+</button>;
export const TrashButton = ({ label, onClick, className = "" }) => <button type="button" className={"plus-btn trash " + className} title={label} aria-label={label} onClick={onClick}><TrashIcon /></button>;
export const Chevron = ({ open }) => <span className={"adm-chev" + (open ? " open" : "")}>‹</span>;

export function Check({ checked, onChange, children }) {
  return (
    <label className="adm-check">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// Drag-to-reorder with pointer events (mouse and touch alike). Elements carry
// data-sort-group={group} data-sort-id={id}; the list reorders live as the pointer passes over
// another element of the same group and onReorder(newList) runs on release if the order changed.
// Pressing on a button/input inside an element doesn't start a drag. moved() is true for a click
// that ended a drag.
export function usePointerSort(list, group, onReorder, canMove = () => true) {
  const [dragList, setDragList] = useState(null);
  const [dragId, setDragId] = useState(null);
  const lastMove = useRef(0);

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
      if (cur.some((x, i) => x.id !== original[i]?.id)) { lastMove.current = Date.now(); onReorder(cur); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return { shown: dragList || list, startDrag, dragId, moved: () => Date.now() - lastMove.current < 300 };
}

// A text edited in its place: Enter saves; Esc or a click elsewhere cancels, after asking when
// something was typed.
export function InlineEdit({ initial = "", onSave, onCancel, width = 180, className = "", placeholder }) {
  const [text, setText] = useState(initial);
  const input = useRef(null);
  const busy = useRef(false); // asking or saving: losing the focus means nothing then
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  async function leave() {
    if (busy.current) return;
    busy.current = true;
    if (text.trim() && text !== initial && !(await askCancel())) {
      busy.current = false;
      return input.current?.focus();
    }
    onCancel();
  }
  async function save() {
    if (busy.current) return;
    if (!text.trim() || text.trim() === initial) return onCancel();
    busy.current = true;
    if (await onSave(text.trim()) === false) { // refused (e.g. the name is taken): stay open
      busy.current = false;
      input.current?.focus();
    }
  }
  return (
    <input
      ref={input} type="text" className={"inline-edit " + className} style={{ width }} value={text} placeholder={placeholder} aria-label={placeholder || "עריכה"}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); save(); }
        if (e.key === "Escape") leave();
      }}
      onBlur={() => setTimeout(() => { if (input.current && document.activeElement !== input.current) leave(); }, 120)}
    />
  );
}

// A field that saves by itself, on Enter or when leaving it; Esc puts back what was there
export function SavedField({ value, onSave, type = "text", allowEmpty = false, ...rest }) {
  const [text, setText] = useState(value ?? "");
  const undo = useRef(false);
  useEffect(() => setText(value ?? ""), [value]);
  function commit() {
    if (undo.current) { undo.current = false; return; }
    const next = String(text).trim();
    if (next === String(value ?? "")) return;
    if (!next && !allowEmpty) return setText(value ?? "");
    onSave(type === "number" ? Number(next) : next);
  }
  return (
    <input
      {...rest} type={type} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.target.blur(); }
        if (e.key === "Escape") { undo.current = true; setText(value ?? ""); e.target.blur(); }
      }}
    />
  );
}

const plain = (s) => String(s || "").replace(/["'״׳`.\-_\s]/g, "").toLowerCase();
export const itemMatches = (item, q) => [item.name, ...(item.aliases || [])].some((n) => plain(n).includes(plain(q)));

// Choosing one of the 400 items: type part of its name and pick
export function ItemSelect({ items, value, onChange, placeholder = "חיפוש פריט..." }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const chosen = items.find((it) => it.id === value);
  const found = q.trim() ? items.filter((it) => itemMatches(it, q)).slice(0, 30) : [];
  const pick = (it) => { onChange(it.id); setQ(""); setOpen(false); };
  return (
    <div className="item-select">
      <input
        type="text" value={open ? q : chosen ? chosen.name : ""} placeholder={placeholder} aria-label={placeholder}
        onFocus={() => { setQ(""); setOpen(true); }} onBlur={() => setOpen(false)}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { e.preventDefault(); pick(found[0]); e.target.blur(); } }}
      />
      {open && q.trim() && (
        <div className="item-select-list">
          {found.map((it) => <button type="button" key={it.id} onPointerDown={(e) => { e.preventDefault(); pick(it); document.activeElement?.blur(); }}>{it.name} <span className="muted">{it.main_name}</span></button>)}
          {!found.length && <div className="muted" style={{ padding: "8px 12px" }}>לא נמצא פריט בשם הזה.</div>}
        </div>
      )}
    </div>
  );
}
