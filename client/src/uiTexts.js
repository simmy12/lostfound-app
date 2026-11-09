// The report form's fixed wording, editable by the admin ("טקסטים קבועים"). The defaults live here;
// the server stores only the texts the admin changed. These aren't questions in the catalog and
// don't take part in matching. [פריט] / [איבדת/מצאת] are filled in when the form is shown.
import { createContext, useContext } from "react";

export const UI_TEXTS = [
  { key: "nearby_prompt", where: "שאלה על פריטים סמוכים", default: "האם היו פריטים נוספים ליד ה[פריט] שנראים ששייכים לאותו אדם?" },
  { key: "nearby_title", where: "כותרת של כל פריט סמוך (המספר מתווסף לבד)", default: "פריט סמוך" },
  { key: "which_item", where: "בחירת פריט בתוך פריט סמוך / תכולה", default: "איזה פריט?" },
  { key: "contained_prompt", where: "שאלה אם הפריט היה בתוך משהו", default: "האם ה[פריט] היה בתוך משהו (תיק, מזוודה וכד')?" },
  { key: "container_title", where: "כותרת בחירת הדבר שהפריט היה בתוכו", default: "בתוך מה היה?" },
  { key: "contents_prompt", where: "שאלה אם היו דברים בתוך הפריט", default: "האם היו דברים בתוך ה[פריט]?" },
  { key: "contents_title", where: "כותרת של כל פריט שהיה בפנים (המספר מתווסף לבד)", default: "פריט" },
  { key: "contents_of", where: "כותרת התכולה של מה שהפריט היה בתוכו", default: "תכולת ה[פריט]:" },
  { key: "more_contents_prompt", where: "שאלה אם היו עוד דברים יחד עם הפריט", default: "האם היו עוד דברים בתוך ה[פריט]?" },
  { key: "other_item_prompt", where: "כשבוחרים פריט \"אחר\"", default: "מה בעצם [איבדת/מצאת]? (שדה חובה)" },
  { key: "photos_label", where: "הוספת תמונות (הסוגריים \"לא חובה, עד 2\" מתווספים לבד)", default: "תמונות של הפריט" },
  { key: "free_text_label", where: "שדה התיאור החופשי", default: "תיאור נוסף/הערה" },
];

const DEFAULTS = Object.fromEntries(UI_TEXTS.map((t) => [t.key, t.default]));

export function makeText(overrides = {}) {
  return (key, vars = {}) => {
    let s = overrides[key] || DEFAULTS[key];
    for (const [name, value] of Object.entries(vars)) s = s.split(`[${name}]`).join(value);
    return s;
  };
}

export const UiTexts = createContext({});
export const useText = () => makeText(useContext(UiTexts));
