-- ===================== Lost & Found DB Schema =====================
-- The starting point: the whole structure as it stood when numbered migrations began (Dec 2026).
-- Runs only on an EMPTY database. A database that already has the tables (the live one, or a
-- loaded backup) is only checked against this file, then marked as having it — see src/db/migrate.js.
-- Never edit this file: every later change is a new file in this folder.

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('user','rep','admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Categories / Items master data =====

CREATE TABLE categories_main (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE categories_sub (
  id       SERIAL PRIMARY KEY,
  main_id  INTEGER NOT NULL REFERENCES categories_main(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  UNIQUE (main_id, name)
);

CREATE TABLE items (
  -- container_order: position in the "בתוך מה היה?" list (items with is_common_container)
  id                INTEGER PRIMARY KEY,      -- keeps original מזהה פריט ids from source data
  sub_id            INTEGER NOT NULL REFERENCES categories_sub(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  can_be_contained  BOOLEAN NOT NULL DEFAULT true,  -- ask "was this inside something?" (e.g. false for a stroller)
  can_have_nearby   BOOLEAN NOT NULL DEFAULT true,  -- ask "were other items found/lost nearby?"
  can_contain_items BOOLEAN NOT NULL DEFAULT false, -- ask "what was inside it?" (true for bags/suitcases etc.)
  is_common_container BOOLEAN NOT NULL DEFAULT false, -- offered in the curated "בתוך מה היה?" list
  container_order   INTEGER NOT NULL DEFAULT 0,     -- position in that list (admin drags to reorder)
  is_hidden         BOOLEAN NOT NULL DEFAULT false, -- admin "deleted" it: gone from every list, kept on past reports
  multi_unit        BOOLEAN NOT NULL DEFAULT false, -- reporter says how many (e.g. rings) and describes each; one report per unit
  max_units         INTEGER NOT NULL DEFAULT 5,
  units_prompt      TEXT,                           -- the "how many?" question wording, set by the admin per item (no default)
  units_hint        TEXT,                           -- the note shown above the units' descriptions
  units_extras      TEXT[] NOT NULL DEFAULT '{}',   -- answers besides the numbers, e.g. "יותר מ-5", "לא ידוע" (one description)
  is_other_placeholder BOOLEAN NOT NULL DEFAULT false -- the generic "אחר" item; picking it requires free text and queues the report for admin review
);

-- each item's own "בתוך מה היה?" list (admin-set; new items start empty)
CREATE TABLE item_containers (
  item_id           INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  container_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  display_order     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, container_item_id)
);

-- ===== Attributes (dynamic question bank) =====

CREATE TABLE attributes (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,  -- not unique: e.g. many items each have their own "צבע"
  input_type TEXT NOT NULL DEFAULT 'single' CHECK (input_type IN ('single','multi','text','number','boolean','date')),
  scope      TEXT NOT NULL DEFAULT 'item' CHECK (scope IN ('item','universal')),
  max_select INTEGER NOT NULL DEFAULT 2, -- how many answers a 'multi' question allows
  is_city    BOOLEAN NOT NULL DEFAULT false, -- a city question, whatever its wording (city list, up to max_select cities, rep's city search)
  sort_alpha BOOLEAN NOT NULL DEFAULT false, -- answers in א-ב order (pinned answers aside)
  other_position TEXT NOT NULL DEFAULT 'end' CHECK (other_position IN ('end','start','sorted')), -- the automatic "אחר" when sorting
  -- follow-up question: asked only when the answer parent_value_id is picked (foreign key added below)
  parent_value_id      INTEGER,
  followup_order       INTEGER NOT NULL DEFAULT 0,
  followup_required    BOOLEAN NOT NULL DEFAULT false,
  followup_allow_other BOOLEAN NOT NULL DEFAULT true,
  followup_weight      INTEGER NOT NULL DEFAULT 5,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE attribute_values (
  id           SERIAL PRIMARY KEY,
  attribute_id INTEGER NOT NULL REFERENCES attributes(id) ON DELETE CASCADE,
  value        TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  hidden       BOOLEAN NOT NULL DEFAULT false, -- used by past reports, so hidden instead of deleted
  detail_kind  TEXT,  -- picking this answer opens a follow-up: 'text' or 'letters_or_text'
  detail_prompt TEXT, -- the follow-up's question, e.g. "מה השם?"
  detail_required BOOLEAN NOT NULL DEFAULT true, -- the follow-up must be filled in
  pin          TEXT CHECK (pin IN ('start','end')), -- kept at the start/end when the question sorts א-ב
  UNIQUE (attribute_id, value)
);

ALTER TABLE attributes ADD CONSTRAINT attributes_parent_value_id_fkey
  FOREIGN KEY (parent_value_id) REFERENCES attribute_values(id) ON DELETE CASCADE;

-- which attributes apply to which item, in what order, with what matching weight
CREATE TABLE item_attributes (
  item_id       INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  attribute_id  INTEGER NOT NULL REFERENCES attributes(id) ON DELETE CASCADE,
  display_order INTEGER NOT NULL DEFAULT 0,
  weight        INTEGER NOT NULL DEFAULT 10,
  required      BOOLEAN NOT NULL DEFAULT false, -- admin-togglable; nothing is required by default
  allow_other   BOOLEAN NOT NULL DEFAULT true,  -- offer the automatic "אחר" option
  conditions    JSONB, -- show only if… (other questions of this item) — see src/lib/conditions.js
  PRIMARY KEY (item_id, attribute_id)
);

-- universal attributes (location/date) + their weight, applies to every report
CREATE TABLE universal_attributes (
  attribute_id  INTEGER PRIMARY KEY REFERENCES attributes(id) ON DELETE CASCADE,
  display_order INTEGER NOT NULL DEFAULT 0,
  weight        INTEGER NOT NULL DEFAULT 10,
  required      BOOLEAN NOT NULL DEFAULT false,
  allow_other   BOOLEAN NOT NULL DEFAULT true,
  show_if_value_id INTEGER REFERENCES attribute_values(id) ON DELETE SET NULL, -- old single condition, replaced by conditions
  conditions    JSONB -- show only if… (other base questions) — see src/lib/conditions.js
);

-- ===== Reports =====

CREATE TABLE reports (
  id             SERIAL PRIMARY KEY,
  type           TEXT NOT NULL CHECK (type IN ('lost','found')),
  item_id        INTEGER NOT NULL REFERENCES items(id),
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','matched','closed')),
  free_text      TEXT,  -- "תיאור נוסף"
  note           TEXT,  -- "הערה" — a second, separate free-text field
  units_label    TEXT, -- multi-unit item: the non-number "how many?" answer picked (e.g. "לא ידוע")
  other_item_text TEXT, -- mandatory free text typed when item_id is the "אחר" placeholder — queues the report for admin review
  contact_name   TEXT,
  contact_phone  TEXT,
  contact_phone2 TEXT,           -- optional second phone
  contact_email  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- actual answers given for a report: both universal (location/date) and item-specific attributes.
-- A 'multi' attribute (e.g. color) can have several rows for the same (report, attribute) — one
-- per selected value. A 'single' attribute has at most one. free_text (with value_id null) means
-- the reporter picked "אחר" and typed their own value, EXCEPT for attributes whose input_type is
-- itself 'text' (like city), where free_text is just the normal answer.
CREATE TABLE report_attribute_values (
  id             SERIAL PRIMARY KEY,
  report_id      INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  attribute_id   INTEGER NOT NULL REFERENCES attributes(id) ON DELETE CASCADE,
  value_id       INTEGER REFERENCES attribute_values(id),   -- for select-type attributes
  free_text      TEXT,                                       -- for text-type attributes, or an "אחר" fill-in
  UNIQUE (report_id, attribute_id, value_id)
);

-- matches computed on demand, persisted once a rep confirms one
CREATE TABLE matches (
  id           SERIAL PRIMARY KEY,
  lost_report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  found_report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  score        NUMERIC(5,2) NOT NULL,
  confirmed    BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (lost_report_id, found_report_id)
);

-- "מכיל/מוכל": a container report (e.g. a suitcase) holding one or more content reports
-- (e.g. a wallet, keys — each a fully independent report). One content belongs to one container.
CREATE TABLE report_container_links (
  container_report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  content_report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  PRIMARY KEY (content_report_id)
);

-- items reported as found/lost near each other, likely belonging to the same person.
-- Symmetric peer link — stored once per pair (report_id_a < report_id_b).
CREATE TABLE report_nearby_links (
  report_id_a INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  report_id_b INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  CHECK (report_id_a < report_id_b),
  PRIMARY KEY (report_id_a, report_id_b)
);

-- photos attached to a report by the reporter (resized in the browser), up to 2 per report
CREATE TABLE report_photos (
  id         SERIAL PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- the "פרטי קשר" section, admin-defined. The original four fields fill their column in reports
-- (column_name); fields added later keep their answers in report_contact_values.
CREATE TABLE contact_fields (
  id            SERIAL PRIMARY KEY,
  column_name   TEXT UNIQUE,
  label         TEXT NOT NULL,
  field_type    TEXT NOT NULL DEFAULT 'text' CHECK (field_type IN ('text','tel','email')),
  required      BOOLEAN NOT NULL DEFAULT false,
  active        BOOLEAN NOT NULL DEFAULT true, -- "deleted" fields are kept for past reports
  display_order INTEGER NOT NULL DEFAULT 0
);

INSERT INTO contact_fields (column_name, label, field_type, display_order) VALUES
  ('contact_name', 'שם מלא', 'text', 0),
  ('contact_phone', 'טלפון', 'tel', 1),
  ('contact_phone2', 'טלפון נוסף', 'tel', 2),
  ('contact_email', 'אימייל', 'email', 3);

CREATE TABLE report_contact_values (
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  field_id  INTEGER NOT NULL REFERENCES contact_fields(id) ON DELETE CASCADE,
  value     TEXT NOT NULL,
  PRIMARY KEY (report_id, field_id)
);

-- report form's fixed wording changed by the admin; defaults live in client/src/uiTexts.js
CREATE TABLE ui_texts (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX idx_items_sub ON items(sub_id);
CREATE INDEX idx_rcl_container ON report_container_links(container_report_id);
CREATE INDEX idx_rnl_a ON report_nearby_links(report_id_a);
CREATE INDEX idx_rnl_b ON report_nearby_links(report_id_b);
CREATE INDEX idx_reports_item ON reports(item_id);
CREATE INDEX idx_reports_type_status ON reports(type, status);
CREATE INDEX idx_rav_report ON report_attribute_values(report_id);
CREATE INDEX idx_rav_attribute ON report_attribute_values(attribute_id);
