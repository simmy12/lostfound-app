-- לבעלת האתר: הוספת מקום לכל מה שחסר מהדמו: שמות נוספים לפריטים, תתי פריטים, שאלות בתוך שאלות, הסבר מתחת לשאלה, "פרטים מזהים", סדר חלקי הטופס והגדרות. שום דבר לא נמחק. דבר אחד ייראה מיד גם באתר החי: בשאלה "איזו חברת אוטובוס?" יתווספו כל חברות האוטובוס.

-- What the admin screen and the report form had in the design demo and the database had no place for.
-- Only additions: the version of the site from before this keeps working on the changed database.

ALTER TABLE items ADD COLUMN aliases TEXT[] NOT NULL DEFAULT '{}';            -- other names the form's search finds it by
ALTER TABLE items ADD COLUMN parent_item_id INTEGER REFERENCES items(id) ON DELETE SET NULL; -- shown under that item in the admin's list
ALTER TABLE items ADD COLUMN ask_id BOOLEAN NOT NULL DEFAULT true;            -- ask "was there anything identifying on it?"
ALTER TABLE items ADD COLUMN contents_max INTEGER NOT NULL DEFAULT 5;         -- how many items "what was inside it?" takes
ALTER TABLE items ADD COLUMN nearby_max INTEGER NOT NULL DEFAULT 3;           -- how many items "what was next to it?" takes

ALTER TABLE attributes ADD COLUMN hint TEXT;                                  -- small explanation under the question
ALTER TABLE attributes ADD COLUMN is_dropdown BOOLEAN NOT NULL DEFAULT false; -- a 'single' question shown as a dropdown
ALTER TABLE attributes ADD COLUMN is_busline BOOLEAN NOT NULL DEFAULT false;  -- a 'text' question that suggests bus lines
ALTER TABLE attributes ADD COLUMN line_of INTEGER REFERENCES attributes(id) ON DELETE SET NULL; -- the question with the bus company
ALTER TABLE attributes ALTER COLUMN followup_weight SET DEFAULT 1;
ALTER TABLE item_attributes ALTER COLUMN weight SET DEFAULT 1;
ALTER TABLE universal_attributes ALTER COLUMN weight SET DEFAULT 1;

ALTER TABLE contact_fields ADD COLUMN options TEXT[] NOT NULL DEFAULT '{}';   -- not empty: the reporter picks one of these
ALTER TABLE reports ADD COLUMN id_text TEXT;                                  -- the identifying detail (name, phone, note...)

-- settings of the report form (order of its parts and so on); defaults live in client/src/settings.js
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- items that already have a question of their own about identifying details aren't asked twice
UPDATE items SET ask_id = false WHERE id IN (
  SELECT ia.item_id FROM item_attributes ia JOIN attributes a ON a.id = ia.attribute_id WHERE a.name LIKE 'פרטים מזהים%'
);

-- the other names written in the demo, for the same items here
UPDATE items i SET aliases = w.aliases
FROM (VALUES
  ('שרשרת', ARRAY['שרשראות', 'שרשרות', 'תליונים', 'מחרוזת', 'מחרוזות', 'ענק', 'קולר']::text[]),
  ('צמיד', ARRAY['צמידים', 'אצעדה']::text[]),
  ('טבעת', ARRAY['טבעות']::text[]),
  ('עגיל', ARRAY['עגילים']::text[]),
  ('שעון', ARRAY['שעונים', 'שעוני יד', 'watch']::text[]),
  ('שעון יד', ARRAY['שעונים', 'שעוני יד', 'watch']::text[]),
  ('מזוודה', ARRAY['מזוודות', 'מיזוודה', 'טרולים']::text[]),
  ('תיק צד', ARRAY['תיקים', 'תיקי צד', 'תיק כתף', 'פאוץ''']::text[]),
  ('תיק גב/ילקוט', ARRAY['תיקים', 'תיקי גב', 'תרמילים', 'ילקוטים', 'backpack']::text[]),
  ('תעודת זהות', ARRAY['ת"ז', 'תעודות זהות', 'תעודה']::text[]),
  ('דרכון', ARRAY['דרכונים', 'פספורטים', 'passport']::text[]),
  ('רשיון נהיגה', ARRAY['רשיונות', 'רישיונות נהיגה', 'רישיון נהיגה']::text[]),
  ('כ. אשראי', ARRAY['כרטיסי אשראי', 'קרדיט', 'כרטיס בנק', 'כרטיס אשראי']::text[]),
  ('כ. קופ"ח', ARRAY['כרטיס קופ"ח', 'כרטיסי קופת חולים', 'כרטיס מגנטי', 'כרטיס קופת חולים']::text[]),
  ('פלאפון', ARRAY['טלפונים ניידים', 'פלאפונים', 'פלפון', 'סלולרי', 'סלולארי', 'מכשיר', 'סמארטפון', 'סמרטפון', 'phone', 'טלפון נייד']::text[]),
  ('מחשב', ARRAY['מחשבים ניידים', 'לפטופים', 'לפטוף', 'נוטבוק', 'laptop', 'מחשב נייד']::text[]),
  ('אייפד/טאבלט', ARRAY['טאבלטים', 'טבלטים', 'אייפאד', 'ipad', 'tablet']::text[]),
  ('אוזניות', ARRAY['אוזנייה', 'אוזניה', 'אזניות', 'איירפודס', 'אירפודס', 'airpods', 'הדפונים', 'באדס']::text[]),
  ('מטענים', ARRAY['כבל טעינה', 'סוללה ניידת', 'פאוור בנק', 'power bank']::text[]),
  ('מעיל', ARRAY['מעילים', 'ג''קטים', 'דובון', 'דובונים', 'פוך']::text[]),
  ('סוודר', ARRAY['סוודרים', 'סווטר', 'קרדיגן', 'קרדיגנים', 'פליזים', 'קפוצ''ון', 'הודי', 'סווטשירט', 'סוויטשירט', 'סריג']::text[]),
  ('צעיף', ARRAY['צעיפים', 'שאלים', 'מטפחות', 'סקארף']::text[]),
  ('כפפות', ARRAY['כפפה', 'כפפת']::text[]),
  ('גרביים', ARRAY['גרבים', 'גרביונים', 'גרביון']::text[]),
  ('כיפה', ARRAY['כיפות', 'כפה', 'כפות', 'יארמולקה']::text[]),
  ('נעליים', ARRAY['נעלים', 'סנדלים', 'כפכף', 'כפכפים', 'מגף', 'מגפים']::text[]),
  ('ספרים ותפילות', ARRAY['סידורים', 'סדורים', 'חומשים', 'חמשים', 'חומשי תורה', 'תנ"ך', 'ספרים', 'ספרון', 'חוברת', 'חוברות', 'סידור', 'חומש', 'ספר']::text[]),
  ('תפילין וטלית', ARRAY['תפלין', 'תפילין של ראש', 'תפילין של יד', 'תיק תפילין', 'תיק טו"ת', 'תיק לטלית', 'תיק לתפילין', 'תיקי טלית ותפילין', 'תיק טלית ותפלין']::text[]),
  ('טלית', ARRAY['טליתות', 'טליתים', 'טלית גדולה']::text[]),
  ('מפתחות וצ''יפים', ARRAY['צרור מפתחות', 'מפתח רכב', 'שלט רכב']::text[]),
  ('משקפיים', ARRAY['משקפי ראיה', 'משקפים', 'משקפי ראייה', 'משקפי שמש']::text[]),
  ('מוצץ/מחזיק מוצץ', ARRAY['מוצצים', 'מציצה', 'פטמה']::text[]),
  ('בקבוק', ARRAY['בקבוקים', 'בקבוקי מים', 'בקבוק שתייה', 'בקבוק שתיה', 'תרמוסים', 'מימייה', 'מימיה', 'בקבוק מים']::text[]),
  ('מטריה', ARRAY['מטריות', 'מטרייה']::text[]),
  ('קופסת תכשיטים', ARRAY['נרתיקי תכשיטים', 'נרתיק לתכשיטים', 'קופסה לתכשיטים', 'תיבת תכשיטים', 'נרתיק תכשיטים']::text[]),
  ('קלמר (עם/בלי תכולה)', ARRAY['קלמרים', 'pencil case']::text[])
) AS w(name, aliases) WHERE i.name = w.name;

-- when several items were in the same bag, these get all their questions; for any other item a name is enough
INSERT INTO settings (key, value)
SELECT 'inside_detail', coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) FROM items
WHERE NOT is_hidden AND name IN ('ארנק', 'תעודת זהות', 'תפילין וטלית', 'תפילין עם טלית', 'תפילין ללא טלית', 'תיק צד', 'תיק גב/ילקוט');

-- the bus companies, as a dropdown in א-ב order with "לא ידוע" last, and line suggestions for the picked company
INSERT INTO attribute_values (attribute_id, value, display_order)
SELECT a.id, c.name, 100 + c.pos
FROM attributes a JOIN universal_attributes ua ON ua.attribute_id = a.id
CROSS JOIN unnest(ARRAY['אגד', 'אלקטרה אפיקים', 'אלקטרה אפיקים תחבורה (לשעבר אגד תעבורה)', 'אקסטרה', 'אקסטרה ירושלים', 'בית שמש אקספרס', 'גי.בי.טורס', 'גלים', 'דן', 'דן באר שבע', 'דן בדרום', 'דן נתיבים בעמ', 'דרך אגד עוטף ירושלים', 'יונייטד טורס', 'ירושלים - עיסאוויה מחנה שעפאט איחוד', 'ירושלים-אבו-תור-ענאתא איחוד', 'ירושלים-אלווסט איחוד', 'ירושלים-דרום איחוד', 'ירושלים-צור באהר איחוד', 'ירושלים-רמאללה איחוד', 'מועצה אזורית אילות', 'מועצה אזורית גולן', 'מטרופולין', 'נסיעות ותיירות', 'נתיב אקספרס', 'סופרבוס', 'קווים', 'ש.א.מ', 'תנופה']) WITH ORDINALITY AS c(name, pos)
WHERE a.name = 'איזו חברת אוטובוס?'
ON CONFLICT (attribute_id, value) DO NOTHING;
UPDATE attribute_values v SET pin = 'end' FROM attributes a JOIN universal_attributes ua ON ua.attribute_id = a.id
WHERE v.attribute_id = a.id AND a.name = 'איזו חברת אוטובוס?' AND v.value = 'לא ידוע';
UPDATE attributes a SET is_dropdown = true, sort_alpha = true FROM universal_attributes ua
WHERE ua.attribute_id = a.id AND a.name = 'איזו חברת אוטובוס?' AND a.input_type = 'single';
UPDATE attributes a SET is_busline = true, line_of = c.id FROM universal_attributes ua, attributes c JOIN universal_attributes uc ON uc.attribute_id = c.id
WHERE ua.attribute_id = a.id AND a.name = 'מה מספר הקו?' AND a.input_type = 'text' AND c.name = 'איזו חברת אוטובוס?';
