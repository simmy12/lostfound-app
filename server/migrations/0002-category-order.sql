-- The admin sets the order of categories, sub-categories and items (until now: alphabetical).
-- The starting order follows the demo she approved. What the demo didn't have keeps the order of the
-- original catalog (by id), and "אחר" comes last. Unknown names are fine: they go after the listed ones.
ALTER TABLE categories_main ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE categories_sub  ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items           ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;

UPDATE categories_main c SET display_order = o.pos
FROM (
  SELECT m.id, ROW_NUMBER() OVER (ORDER BY (m.name LIKE 'אחר%'), w.pos NULLS LAST, m.id) AS pos
  FROM categories_main m LEFT JOIN unnest(ARRAY[
    'תכשיטים',
    'מזוודות, תיקים, ארנקים, נרתיקים',
    'כסף, כרטיסים ומסמכים',
    'אלקטרוניקה',
    'ביגוד, הנעלה וכיסויי ראש',
    'ספרים ותפילות',
    'תשמישי קדושה, שבת וחגים',
    'מפתחות וצ''יפים',
    'משקפיים',
    'תינוקות',
    'אביזרי שיער, קוסמטיקה, תרופה וטבע',
    'ציוד רפואי ואביזרי שיניים',
    'כלי מיטה ושינה, מגבות וטקסטיל',
    'ציוד לבית וכלים',
    'פנאי וספורט',
    'ציוד ואביזרים שונים',
    'שקית עם מגוון פריטים',
    'קופסא עם מגוון פריטים'
  ]) WITH ORDINALITY AS w(name, pos) ON w.name = m.name
) o WHERE c.id = o.id;

UPDATE categories_sub c SET display_order = o.pos
FROM (
  SELECT s.id, ROW_NUMBER() OVER (PARTITION BY s.main_id ORDER BY (s.name LIKE 'אחר%'), w.pos NULLS LAST, s.id) AS pos
  FROM categories_sub s JOIN categories_main m ON m.id = s.main_id
  LEFT JOIN (VALUES
    ('תכשיטים', 'שרשרת', 1), ('תכשיטים', 'צמיד', 2), ('תכשיטים', 'טבעת', 3), ('תכשיטים', 'עגיל', 4), ('תכשיטים', 'שעון', 5),
    ('מזוודות, תיקים, ארנקים, נרתיקים', 'ארנק', 1), ('מזוודות, תיקים, ארנקים, נרתיקים', 'תיק', 2),
    ('מזוודות, תיקים, ארנקים, נרתיקים', 'מזוודה', 3), ('מזוודות, תיקים, ארנקים, נרתיקים', 'נרתיק', 4),
    ('כסף, כרטיסים ומסמכים', 'מסמכים', 1), ('כסף, כרטיסים ומסמכים', 'כרטיסים', 2),
    ('אלקטרוניקה', 'מחשבים סלולר ותקשורת', 1),
    ('ביגוד, הנעלה וכיסויי ראש', 'ביגוד עליון', 1), ('ביגוד, הנעלה וכיסויי ראש', 'ביגוד', 2),
    ('ביגוד, הנעלה וכיסויי ראש', 'כובעים/כיסוי ראש', 3), ('ביגוד, הנעלה וכיסויי ראש', 'הנעלה', 4)
  ) AS w(main, name, pos) ON w.main = m.name AND w.name = s.name
) o WHERE c.id = o.id;

UPDATE items i SET display_order = o.pos
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY sub_id ORDER BY (name LIKE 'אחר%'), (name <> 'פלאפון'), id) AS pos FROM items
) o WHERE i.id = o.id;
