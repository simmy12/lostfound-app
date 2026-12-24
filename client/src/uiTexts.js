// The report form's fixed wording, editable by the admin ("נוסחים וסדר"). The defaults live here;
// the server stores only the texts the admin changed. These aren't questions in the catalog and
// don't take part in matching. [פריט] / [מספר] / [איבדת/מצאת] are filled in when the form is shown.
import { createContext, useContext } from "react";

const t = (key, where, text) => ({ key, where, default: text });
export const UI_TEXT_GROUPS = [
  { title: "ראש הטופס", texts: [
    t("form_title", "כותרת הטופס", "דיווח על אבדה או מציאה"),
    t("item_group", "כותרת קבוצת הפריט", "מה נאבד / מה נמצא"),
    t("where_group", "כותרת קבוצת מתי ואיפה", "מתי ואיפה"),
    t("contact_group", "כותרת קבוצת הפרטים האישיים", "פרטים אישיים"),
    t("kind_question", "השאלה הראשונה בטופס", "אבדה או מציאה?"),
    t("kind_lost", "תשובה: אבדה", "איבדתי משהו"),
    t("kind_found", "תשובה: מציאה", "מצאתי משהו"),
  ] },
  { title: "שלבי הטופס (השמות בפס שלמעלה)", texts: [
    t("step_item", "שלב הפריט", "פריט"),
    t("step_details", "שלב פרטי הפריט", "פרטים"),
    t("step_where", "שלב מתי ואיפה", "מיקום ותאריך"),
    t("step_contact", "שלב הפרטים האישיים", "פרטי קשר"),
    t("details_group", "כותרת שלב פרטי הפריט", "פרטי הפריט"),
    t("next", "כפתור הבא", "הבא"),
    t("back", "כפתור חזור", "חזור"),
  ] },
  { title: "בחירת הפריט", texts: [
    t("item_question", "השאלה", "מה היה הפריט?"),
    t("item_hint", "הסבר מתחת לשאלה", "כתבו במילים שלכם, למשל: ארנק, ת\"ז, פלאפון, שרשרת"),
    t("not_found", "כשלא נמצא פריט", "לא מצאנו פריט בשם הזה. נסו לכתוב במילה אחרת."),
    t("other_item_prompt", "כשבוחרים פריט \"אחר\"", "מה בעצם [איבדת/מצאת]?"),
  ] },
  { title: "היה בתוך משהו", texts: [
    t("contained_prompt", "השאלה", "האם הפריט ([פריט]) היה בתוך משהו? למשל בתוך ארנק, תיק או מזוודה"),
    t("contained_more_prompt", "השאלה כשיש עוד שכבה", "האם גם הפריט \"[פריט]\" היה בתוך משהו?"),
    t("container_title", "בתוך מה?", "בתוך מה היה הפריט \"[פריט]\"?"),
    t("more_contents_prompt", "שאלה על פריטים נוספים בפנים", "האם היו פריטים נוספים בתוך ה[פריט]?"),
    t("more_contents_hint", "הסבר לפריטים הנוספים", "אפשר לרשום עד 5 פריטים, כולל ה[פריט]."),
    t("more_contents_item", "כל פריט נוסף", "פריט [מספר] שהיה בתוך ה[פריט]"),
    t("inside_note", "הודעה למדווח", "הדיווח יירשם גם תחת הפריט החיצוני: [פריט]."),
  ] },
  { title: "תכולה (מה היה בתוך הפריט)", texts: [
    t("contents_prompt", "השאלה", "האם היו דברים בתוך הפריט ([פריט])?"),
    t("contents_title", "כל פריט בתכולה", "פריט [מספר] שהיה בתוך ה[פריט]"),
  ] },
  { title: "פריטים בסמוך", texts: [
    t("nearby_prompt", "השאלה", "האם היו פריטים נוספים ליד ה[פריט] שנראים ששייכים לאותו אדם?"),
    t("nearby_title", "כל פריט בסמוך", "פריט [מספר] שהיה בסמוך"),
  ] },
  { title: "כמות", texts: [
    t("units_note", "הערה כשבוחרים יותר מאחד", "יש לתאר כל [פריט] בנפרד."),
  ] },
  { title: "פרטים מזהים", texts: [
    t("id_prompt", "השאלה", "האם היה על הפריט או בתוכו משהו מזהה? (שם, מספר טלפון, כתובת, פתק וכדומה)"),
    t("id_text", "שאלת ההמשך", "מה היה כתוב? מה הפרט המזהה?"),
  ] },
  { title: "סוף הטופס", texts: [
    t("photos_label", "הוספת תמונות (הסוגריים \"לא חובה, עד 2\" מתווספים לבד)", "תמונות של הפריט"),
    t("free_text_label", "שדה התיאור החופשי", "תיאור נוסף/הערה"),
    t("submit", "כפתור השליחה", "שליחת הדיווח"),
    t("done_title", "כותרת אחרי שליחה", "הדיווח נשלח בהצלחה"),
    t("done_text", "הודעה אחרי שליחה", "נציגינו יטפלו בפנייה בהקדם. עדכון יישלח לפרטי ההתקשרות שסיפקת."),
  ] },
];

const DEFAULTS = Object.fromEntries(UI_TEXT_GROUPS.flatMap((g) => g.texts).map((x) => [x.key, x.default]));

export function makeText(overrides = {}) {
  return (key, vars = {}) => {
    let s = overrides[key] || DEFAULTS[key];
    for (const [name, value] of Object.entries(vars)) s = s.split(`[${name}]`).join(value);
    return s;
  };
}

export const UiTexts = createContext({});
export const useText = () => makeText(useContext(UiTexts));
