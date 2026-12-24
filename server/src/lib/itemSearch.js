// Finds items by what a reporter typed: the item's name or one of its other names ("ת\"ז" finds
// "תעודת זהות"). Quotes, dashes and spaces don't matter. A name that starts with the text comes first,
// then one with a word that starts with it, then (from 3 letters) one that has it anywhere.
const norm = (s) => String(s || "").replace(/["'״׳`.\-_\s]/g, "").toLowerCase();

function scoreOf(name, q) {
  const n = norm(name);
  if (n.startsWith(q)) return n.length / 100;
  if (String(name).split(/[\s\-/]+/).some((w) => norm(w).startsWith(q))) return 3 + n.length / 100;
  if (q.length >= 3 && n.includes(q)) return 10 + n.length / 100;
  return null;
}

function searchItems(items, text, limit = 20) {
  const q = norm(text);
  if (!q) return [];
  const found = [];
  for (const { aliases, ...item } of items) {
    let best = null;
    [item.name, ...(aliases || [])].forEach((name, i) => {
      const s = scoreOf(name, q);
      if (s != null && (!best || s + (i ? 1 : 0) < best.score)) best = { score: s + (i ? 1 : 0), alias: i ? name : null };
    });
    if (best) found.push({ item: best.alias ? { ...item, alias: best.alias } : item, score: best.score });
  }
  return found.sort((a, b) => a.score - b.score).slice(0, limit).map((f) => f.item);
}

module.exports = { searchItems };
