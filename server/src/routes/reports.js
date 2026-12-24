const express = require("express");
const pool = require("../db/pool");
const asyncHandler = require("../lib/asyncHandler");

const router = express.Router();

const MAX_INSIDE_OTHERS = 4; // other items in the same bag: 5 together with the reported one
const MAX_LAYERS = 3; // a wallet in a bag in a suitcase
const MAX_PHOTOS = 2;

function parseId(req, res, name = "id") {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: `${name} must be an integer` });
    return null;
  }
  return id;
}

// ---- create ----
// Payload:
// { type, item_id, free_text, contact_name, contact_phone, contact_phone2, contact_email,
//   item_answers: [{attribute_id, value_id?|free_text?}, ...],   // this item's own questions
//   universal_answers: [...],                                    // location/date, main report only
//   contents:  [{ item_id, item_answers }, ...],   // "what was inside" (this item is a container), up to the item's contents_max
//   container: { item_id, item_answers, contents?, container? } | null,   // "what was it inside".
//     // container.contents: up to 4 more items that were in it; container.container: what the
//     // container itself was inside, up to 3 layers
//   nearby:    [{ item_id, item_answers }, ...],   // items found/lost nearby, up to the item's nearby_max
//   // a linked item that isn't in the catalog: { item_text } instead of item_id
//   id_text:   what was written on the item (name, phone...), or null
//   units:     [item_answers, ...],
//   photos:    [{ mime, data }] — up to 2, base64 (resized in the browser), main report only
//   contact_values: { [contact_field_id]: text } — admin-added "פרטי קשר" fields
//   }  // multi-unit items (e.g. rings): units 2..N of the same item,
//     // each its own report with its own description, linked to the main one like "nearby"
//
// contents/container/nearby each become their own independent report, sharing the main report's
// universal (location/date) answers — asked once, applied to every report created in this submission.
router.post("/reports", asyncHandler(async (req, res) => {
  const {
    type,
    item_id,
    free_text,
    note,
    other_item_text,
    contact_name,
    contact_phone,
    contact_phone2,
    contact_email,
    item_answers = [],
    universal_answers = [],
    contents = [],
    container = null,
    nearby = [],
    units = [],
    photos = [],
    contact_values = {},
    units_label = null,
    id_text = null,
  } = req.body;

  if (!["lost", "found"].includes(type) || !item_id) {
    return res.status(400).json({ error: "type and item_id are required" });
  }

  const itemR = await pool.query(`SELECT is_other_placeholder, multi_unit, max_units, contents_max, nearby_max FROM items WHERE id = $1`, [item_id]);
  if (!itemR.rows.length) return res.status(400).json({ error: "unknown item_id" });
  if (itemR.rows[0].is_other_placeholder && !(other_item_text || "").trim()) {
    return res.status(400).json({ error: "other_item_text is required when item_id is the generic \"אחר\" item" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    async function insertReport(itemId, answers, otherItemText) {
      const r = await client.query(
        `INSERT INTO reports (type, item_id, free_text, note, other_item_text, contact_name, contact_phone, contact_phone2, contact_email)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [type, itemId, free_text || null, note || null, otherItemText || null, contact_name || null, contact_phone || null, contact_phone2 || null, contact_email || null]
      );
      const reportId = r.rows[0].id;
      const allAnswers = [...answers, ...universal_answers];
      for (const a of allAnswers) {
        if (a.value_id == null && !a.free_text) continue;
        await client.query(
          `INSERT INTO report_attribute_values (report_id, attribute_id, value_id, free_text)
           VALUES ($1,$2,$3,$4) ON CONFLICT (report_id, attribute_id, value_id) DO NOTHING`,
          [reportId, a.attribute_id, a.value_id || null, a.free_text || null]
        );
      }
      return reportId;
    }

    // an item linked to the report: from the catalog, or in the reporter's own words. Those are kept
    // under the generic "אחר" item, where the admin reviews them
    async function insertLinked(c) {
      if (c.item_id) return insertReport(c.item_id, c.item_answers || []);
      const text = String(c.item_text || "").trim();
      const other = (await client.query(`SELECT id FROM items WHERE is_other_placeholder ORDER BY id LIMIT 1`)).rows[0];
      if (!text || !other) throw new Error("a linked item needs item_id or item_text");
      return insertReport(other.id, [], text);
    }
    const linkInside = (containerId, contentId) => client.query(
      `INSERT INTO report_container_links (container_report_id, content_report_id) VALUES ($1,$2)`,
      [containerId, contentId]
    );

    const mainReportId = await insertReport(item_id, item_answers, other_item_text);
    if (String(id_text || "").trim()) await client.query(`UPDATE reports SET id_text = $1 WHERE id = $2`, [String(id_text).trim(), mainReportId]);
    // a non-number "how many?" answer, kept only if it's one the admin offers for this item
    if (units_label) {
      await client.query(
        `UPDATE reports SET units_label = $1 WHERE id = $2
           AND EXISTS (SELECT 1 FROM items WHERE id = $3 AND multi_unit AND $1 = ANY(units_extras))`,
        [String(units_label), mainReportId, item_id]
      );
    }

    for (const p of photos.slice(0, MAX_PHOTOS)) {
      if (!/^image\/(jpeg|png|webp)$/.test(p.mime || "") || !p.data) continue;
      await client.query(`INSERT INTO report_photos (report_id, mime, data) VALUES ($1, $2, $3)`, [mainReportId, p.mime, Buffer.from(p.data, "base64")]);
    }
    for (const [fieldId, value] of Object.entries(contact_values)) {
      if (!(value || "").trim()) continue;
      await client.query(
        `INSERT INTO report_contact_values (report_id, field_id, value) SELECT $1, id, $3 FROM contact_fields WHERE id = $2 AND column_name IS NULL`,
        [mainReportId, Number(fieldId), value.trim()]
      );
    }

    for (const c of contents.slice(0, itemR.rows[0].contents_max)) await linkInside(mainReportId, await insertLinked(c));

    let insideId = mainReportId;
    for (let c = container, layer = 0; c && layer < MAX_LAYERS; c = c.container, layer++) {
      const containerReportId = await insertLinked(c);
      await linkInside(containerReportId, insideId);
      for (const x of (c.contents || []).slice(0, MAX_INSIDE_OTHERS)) await linkInside(containerReportId, await insertLinked(x));
      insideId = containerReportId;
    }

    const extraUnits = itemR.rows[0].multi_unit ? units.slice(0, itemR.rows[0].max_units - 1) : [];
    const linked = [
      ...extraUnits.map((answers) => ({ item_id, item_answers: answers })),
      ...nearby.slice(0, itemR.rows[0].nearby_max),
    ];
    for (const n of linked) {
      const nearbyReportId = await insertLinked(n);
      const [a, b] = [mainReportId, nearbyReportId].sort((x, y) => x - y);
      await client.query(
        `INSERT INTO report_nearby_links (report_id_a, report_id_b) VALUES ($1,$2)
         ON CONFLICT DO NOTHING`,
        [a, b]
      );
    }

    await client.query("COMMIT");
    res.status(201).json({ id: mainReportId });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    res.status(500).json({ error: "failed to create report" });
  } finally {
    client.release();
  }
}));

// ---- search / list (for the rep screen) ----
router.get("/reports", asyncHandler(async (req, res) => {
  const { type, status, main_id, sub_id, item_id, q, date_from, date_to, region, city } = req.query;
  const clauses = [];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };

  if (type) clauses.push(`r.type = ${p(type)}`);
  if (status) clauses.push(`r.status = ${p(status)}`);
  if (item_id) clauses.push(`r.item_id = ${p(item_id)}`);
  if (sub_id) clauses.push(`i.sub_id = ${p(sub_id)}`);
  if (main_id) clauses.push(`cs.main_id = ${p(main_id)}`);
  if (date_from) clauses.push(`r.created_at >= ${p(date_from)}`);
  if (date_to) clauses.push(`r.created_at <= ${p(date_to)}`);
  if (q) clauses.push(`(r.free_text ILIKE ${p("%" + q + "%")} OR r.id_text ILIKE ${p("%" + q + "%")} OR i.name ILIKE ${p("%" + q + "%")} OR r.other_item_text ILIKE ${p("%" + q + "%")})`);
  if (region) clauses.push(`EXISTS (SELECT 1 FROM report_attribute_values rav
     JOIN attributes a ON a.id = rav.attribute_id JOIN attribute_values av ON av.id = rav.value_id
     WHERE rav.report_id = r.id AND a.name = 'אזור ארץ' AND av.value = ${p(region)})`);
  if (city) clauses.push(`EXISTS (SELECT 1 FROM report_attribute_values rav
     JOIN attributes a ON a.id = rav.attribute_id
     WHERE rav.report_id = r.id AND a.is_city AND rav.free_text ILIKE ${p("%" + city + "%")})`);

  const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
  const sql = `
    SELECT r.id, r.type, r.status, r.free_text, r.created_at, r.item_id,
           COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name, cs.name AS sub_name, cm.name AS main_name
    FROM reports r
    JOIN items i ON i.id = r.item_id
    JOIN categories_sub cs ON cs.id = i.sub_id
    JOIN categories_main cm ON cm.id = cs.main_id
    ${where}
    ORDER BY r.created_at DESC
    LIMIT 200`;
  const r = await pool.query(sql, params);
  const reports = r.rows;

  // attach lightweight container/content/nearby names so a rep can spot the fuller picture at a
  // glance — display-only, does not affect matching/scoring.
  if (reports.length) {
    const ids = reports.map((x) => x.id);
    const links = await linksFor(ids);
    for (const rep of reports) Object.assign(rep, links.get(rep.id));
  }

  res.json(reports);
}));

// resolves, for each report id: names of its contents (if it's a container), its container's
// name (if it's inside one), and names of nearby-linked reports.
async function linksFor(reportIds) {
  const result = new Map(reportIds.map((id) => [id, { contents: [], container: null, nearby: [] }]));
  if (!reportIds.length) return result;

  const contentsR = await pool.query(
    `SELECT rcl.container_report_id, rcl.content_report_id,
            COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name, r.type, r.status
     FROM report_container_links rcl
     JOIN reports r ON r.id = rcl.content_report_id
     JOIN items i ON i.id = r.item_id
     WHERE rcl.container_report_id = ANY($1::int[])`,
    [reportIds]
  );
  for (const row of contentsR.rows) {
    if (!result.has(row.container_report_id)) result.set(row.container_report_id, { contents: [], container: null, nearby: [] });
    result.get(row.container_report_id).contents.push({ report_id: row.content_report_id, item_name: row.item_name, type: row.type, status: row.status });
  }

  const containerR = await pool.query(
    `SELECT rcl.content_report_id, rcl.container_report_id,
            COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name, r.type, r.status
     FROM report_container_links rcl
     JOIN reports r ON r.id = rcl.container_report_id
     JOIN items i ON i.id = r.item_id
     WHERE rcl.content_report_id = ANY($1::int[])`,
    [reportIds]
  );
  for (const row of containerR.rows) {
    if (!result.has(row.content_report_id)) result.set(row.content_report_id, { contents: [], container: null, nearby: [] });
    result.get(row.content_report_id).container = { report_id: row.container_report_id, item_name: row.item_name, type: row.type, status: row.status };
  }

  // for each nearby pair touching one of our reports, attach the *other* side's item info to
  // whichever of our reports is present in that pair (usually both, if querying a whole result set)
  const pairsR = await pool.query(
    `SELECT rnl.report_id_a, rnl.report_id_b FROM report_nearby_links rnl
     WHERE rnl.report_id_a = ANY($1::int[]) OR rnl.report_id_b = ANY($1::int[])`,
    [reportIds]
  );
  const otherIds = new Set();
  for (const row of pairsR.rows) { otherIds.add(row.report_id_a); otherIds.add(row.report_id_b); }
  if (otherIds.size) {
    const namesR = await pool.query(
      `SELECT r.id, COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name, r.type, r.status
       FROM reports r JOIN items i ON i.id = r.item_id
       WHERE r.id = ANY($1::int[])`,
      [[...otherIds]]
    );
    const nameById = new Map(namesR.rows.map((x) => [x.id, x]));
    for (const row of pairsR.rows) {
      for (const [anchor, other] of [[row.report_id_a, row.report_id_b], [row.report_id_b, row.report_id_a]]) {
        if (!reportIds.includes(anchor)) continue;
        if (!result.has(anchor)) result.set(anchor, { contents: [], container: null, nearby: [] });
        const info = nameById.get(other);
        if (info) result.get(anchor).nearby.push({ report_id: other, item_name: info.item_name, type: info.type, status: info.status });
      }
    }
  }

  return result;
}

// ---- detail ----
router.get("/reports/:id", asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id == null) return;
  const r = await pool.query(
    `SELECT r.*, COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name,
            cs.name AS sub_name, cm.name AS main_name
     FROM reports r
     JOIN items i ON i.id = r.item_id
     JOIN categories_sub cs ON cs.id = i.sub_id
     JOIN categories_main cm ON cm.id = cs.main_id
     WHERE r.id = $1`,
    [id]
  );
  if (!r.rows.length) return res.status(404).json({ error: "not found" });
  const values = await pool.query(
    `SELECT rav.attribute_id, a.name AS attribute_name, a.scope, a.input_type, rav.value_id, av.value, rav.free_text
     FROM report_attribute_values rav
     JOIN attributes a ON a.id = rav.attribute_id
     LEFT JOIN attribute_values av ON av.id = rav.value_id
     WHERE rav.report_id = $1
     ORDER BY rav.attribute_id`,
    [id]
  );
  const links = await linksFor([id]);
  const photos = await pool.query(`SELECT id FROM report_photos WHERE report_id = $1 ORDER BY id`, [id]);
  const contacts = await pool.query(
    `SELECT f.label, v.value FROM report_contact_values v JOIN contact_fields f ON f.id = v.field_id
     WHERE v.report_id = $1 ORDER BY f.display_order`,
    [id]
  );
  res.json({ ...r.rows[0], answers: values.rows, photo_ids: photos.rows.map((p) => p.id), extra_contacts: contacts.rows, ...links.get(id) });
}));

router.get("/reports/:id/photos/:photoId", asyncHandler(async (req, res) => {
  const r = await pool.query(`SELECT mime, data FROM report_photos WHERE id = $1 AND report_id = $2`, [req.params.photoId, req.params.id]);
  if (!r.rows.length) return res.status(404).end();
  res.set("Content-Type", r.rows[0].mime).set("Cache-Control", "private, max-age=86400").send(r.rows[0].data);
}));

// ---- matches, computed on demand ----
async function computeMatches(reportId) {
  const baseR = await pool.query(`SELECT * FROM reports WHERE id = $1`, [reportId]);
  if (!baseR.rows.length) return null;
  const base = baseR.rows[0];
  const oppositeType = base.type === "lost" ? "found" : "lost";

  const candidatesR = await pool.query(
    `SELECT * FROM reports WHERE type = $1 AND item_id = $2 AND status = 'open' AND id <> $3`,
    [oppositeType, base.item_id, reportId]
  );

  const weightsR = await pool.query(
    `SELECT ia.attribute_id, ia.weight, a.input_type FROM item_attributes ia
     JOIN attributes a ON a.id = ia.attribute_id WHERE ia.item_id = $1
     UNION ALL
     SELECT ua.attribute_id, ua.weight, a.input_type FROM universal_attributes ua
     JOIN attributes a ON a.id = ua.attribute_id
     UNION ALL
     SELECT a.id, a.followup_weight, a.input_type FROM attributes a WHERE a.parent_value_id IS NOT NULL`,
    [base.item_id]
  );
  const weightByAttr = new Map(weightsR.rows.map((w) => [w.attribute_id, w.weight]));
  const dateAttrs = new Set(weightsR.rows.filter((w) => w.input_type === "date").map((w) => w.attribute_id));

  // attribute_id -> Set of value tokens ("v:<id>" for a picked value, "t:<text>" for free text)
  async function valuesFor(rid) {
    const r = await pool.query(
      `SELECT attribute_id, value_id, free_text FROM report_attribute_values WHERE report_id = $1`,
      [rid]
    );
    const map = new Map();
    for (const row of r.rows) {
      const token = row.value_id != null ? `v:${row.value_id}` : `t:${(row.free_text || "").trim().toLowerCase()}`;
      if (!map.has(row.attribute_id)) map.set(row.attribute_id, new Set());
      map.get(row.attribute_id).add(token);
    }
    return map;
  }

  // every choice attribute (yes/no gates aside, which never reach here with >1 value) can now
  // carry up to 2 selected values — any shared value between the two sides counts as a full
  // match on that field, same logic regardless of how many values either side picked.
  function attrMatches(baseSet, candSet) {
    if (!candSet) return false;
    for (const t of baseSet) if (candSet.has(t)) return true;
    return false;
  }

  // dates are an exact day ("t:2026-10-30") or a range ("t:2026-08-01..2026-10-15"): two answers
  // match when their days overlap (an exact day inside a range, or two overlapping ranges)
  function dateSpan(token) {
    const m = /^t:(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(token);
    return m ? [m[1], m[2] || m[1]] : null;
  }
  function datesMatch(baseSet, candSet) {
    if (!candSet) return false;
    for (const a of baseSet) for (const b of candSet) {
      const x = dateSpan(a), y = dateSpan(b);
      if (x && y && x[0] <= y[1] && y[0] <= x[1]) return true;
    }
    return false;
  }

  const baseValues = await valuesFor(reportId);
  const results = [];
  for (const cand of candidatesR.rows) {
    const candValues = await valuesFor(cand.id);
    let earned = 0;
    let possible = 0;
    for (const [attrId, weight] of weightByAttr) {
      const baseSet = baseValues.get(attrId);
      if (!baseSet || !baseSet.size) continue;
      possible += weight;
      const matches = dateAttrs.has(attrId) ? datesMatch : attrMatches;
      if (matches(baseSet, candValues.get(attrId))) earned += weight;
    }
    const score = possible > 0 ? Math.round((earned / possible) * 100) : 0;
    results.push({ report_id: cand.id, score });
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

router.get("/reports/:id/matches", asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id == null) return;
  const results = await computeMatches(id);
  if (results === null) return res.status(404).json({ error: "not found" });
  if (!results.length) return res.json([]);

  const ids = results.map((r) => r.report_id);
  const detail = await pool.query(
    `SELECT r.id, r.type, r.status, r.free_text, r.created_at,
            COALESCE(NULLIF(trim(r.other_item_text), ''), i.name) AS item_name,
            cs.name AS sub_name, cm.name AS main_name
     FROM reports r
     JOIN items i ON i.id = r.item_id
     JOIN categories_sub cs ON cs.id = i.sub_id
     JOIN categories_main cm ON cm.id = cs.main_id
     WHERE r.id = ANY($1::int[])`,
    [ids]
  );
  const byId = new Map(detail.rows.map((d) => [d.id, d]));
  const links = await linksFor(ids);
  res.json(results.map((r) => ({ ...byId.get(r.report_id), score: r.score, ...links.get(r.report_id) })));
}));

// ---- confirm a match ----
router.post("/reports/:id/matches/:otherId/confirm", asyncHandler(async (req, res) => {
  const id = parseId(req, res, "id");
  if (id == null) return;
  const otherId = parseId(req, res, "otherId");
  if (otherId == null) return;
  const baseR = await pool.query(`SELECT type FROM reports WHERE id = $1`, [id]);
  if (!baseR.rows.length) return res.status(404).json({ error: "not found" });
  const lostId = baseR.rows[0].type === "lost" ? id : otherId;
  const foundId = baseR.rows[0].type === "lost" ? otherId : id;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO matches (lost_report_id, found_report_id, score, confirmed)
       VALUES ($1,$2,100,true)
       ON CONFLICT (lost_report_id, found_report_id) DO UPDATE SET confirmed = true`,
      [lostId, foundId]
    );
    await client.query(`UPDATE reports SET status = 'matched' WHERE id IN ($1,$2)`, [lostId, foundId]);
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    res.status(500).json({ error: "failed to confirm match" });
  } finally {
    client.release();
  }
}));

module.exports = router;
