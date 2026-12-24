// In local dev, Vite proxies /api to the server (see vite.config.js). In production, client and
// server are separate deployments, so VITE_API_URL must point at the server's own origin.
const BASE = (import.meta.env.VITE_API_URL || "") + "/api";

async function req(path, options) {
  const res = await fetch(BASE + path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  getCategories: () => req("/categories"),
  getItems: (subId) => req(`/subs/${subId}/items`),
  getItem: (itemId) => req(`/items/${itemId}`),
  searchItems: (q) => req(`/items/search?q=${encodeURIComponent(q)}`),
  getItemAttributes: (itemId) => req(`/items/${itemId}/attributes`),
  getUniversalAttributes: () => req("/universal-attributes"),
  getContactFields: () => req("/contact-fields"),
  getUiTexts: () => req("/ui-texts"),
  getSettings: () => req("/settings"),
  adminSetSetting: (key, value) => req(`/admin/settings/${key}`, { method: "PUT", body: JSON.stringify({ value }) }),
  // the whole backup file as a blob; throws with the status code in the message
  adminBackup: async (password) => {
    const res = await fetch(BASE + "/admin/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) throw new Error(String(res.status));
    return res.blob();
  },
  // throws with the status code in the message (401 = wrong password)
  adminDeleteReport: async (id, password) => {
    const res = await fetch(BASE + `/admin/reports/${id}/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  },
  adminSetUiText: (key, value) => req(`/admin/ui-texts/${key}`, { method: "PUT", body: JSON.stringify({ value }) }),
  photoUrl: (reportId, photoId) => `${BASE}/reports/${reportId}/photos/${photoId}`,

  createReport: (payload) => req("/reports", { method: "POST", body: JSON.stringify(payload) }),
  searchReports: (params) => req(`/reports?${new URLSearchParams(params)}`),
  getReport: (id) => req(`/reports/${id}`),
  getMatches: (id) => req(`/reports/${id}/matches`),
  confirmMatch: (id, otherId) => req(`/reports/${id}/matches/${otherId}/confirm`, { method: "POST" }),

  adminListItems: () => req("/admin/items"),
  adminGetItemAttributes: (itemId) => req(`/admin/items/${itemId}/attributes`),
  adminListAttributes: () => req("/admin/attributes"),
  adminLinkAttribute: (attrId, itemIds) =>
    req(`/admin/attributes/${attrId}/items`, { method: "POST", body: JSON.stringify({ item_ids: itemIds }) }),
  adminGetUniversalAttributes: () => req("/admin/universal-attributes"),
  adminSetItemAttrWeight: (itemId, attrId, weight) =>
    req(`/admin/item-attributes/${itemId}/${attrId}`, { method: "PUT", body: JSON.stringify({ weight }) }),
  adminSetUniversalWeight: (attrId, weight) =>
    req(`/admin/universal-attributes/${attrId}`, { method: "PUT", body: JSON.stringify({ weight }) }),
  adminSetItemAttrRequired: (itemId, attrId, required) =>
    req(`/admin/item-attributes/${itemId}/${attrId}`, { method: "PUT", body: JSON.stringify({ required }) }),
  adminSetItemAttrAllowOther: (itemId, attrId, allow_other) =>
    req(`/admin/item-attributes/${itemId}/${attrId}`, { method: "PUT", body: JSON.stringify({ allow_other }) }),
  adminSetUniversalAllowOther: (attrId, allow_other) =>
    req(`/admin/universal-attributes/${attrId}`, { method: "PUT", body: JSON.stringify({ allow_other }) }),
  adminSetUniversalRequired: (attrId, required) =>
    req(`/admin/universal-attributes/${attrId}`, { method: "PUT", body: JSON.stringify({ required }) }),
  adminAddValue: (attrId, value) =>
    req(`/admin/attributes/${attrId}/values`, { method: "POST", body: JSON.stringify({ value }) }),
  adminSetAttributeType: (attrId, inputType, maxSelect) =>
    req(`/admin/attributes/${attrId}/type`, { method: "PUT", body: JSON.stringify({ input_type: inputType, max_select: maxSelect }) }),
  adminRenameValue: (valueId, value) =>
    req(`/admin/attribute-values/${valueId}`, { method: "PUT", body: JSON.stringify({ value }) }),
  adminRenameItem: (itemId, name) => req(`/admin/items/${itemId}/name`, { method: "PUT", body: JSON.stringify({ name }) }),
  adminDeleteValues: (ids) => req("/admin/attribute-values/delete", { method: "POST", body: JSON.stringify({ ids }) }),
  adminSetValueDetail: (valueId, detailKind, detailPrompt, detailRequired = true) =>
    req(`/admin/attribute-values/${valueId}/detail`, { method: "PUT", body: JSON.stringify({ detail_kind: detailKind, detail_prompt: detailPrompt, detail_required: detailRequired }) }),
  adminSetUniversalConditions: (attrId, conditions) =>
    req(`/admin/universal-attributes/${attrId}/conditions`, { method: "PUT", body: JSON.stringify({ conditions }) }),
  adminSetItemConditions: (itemId, attrId, conditions) =>
    req(`/admin/item-attributes/${itemId}/${attrId}/conditions`, { method: "PUT", body: JSON.stringify({ conditions }) }),
  adminCopyQuestions: (itemId, fromItemId, attributeIds) =>
    req(`/admin/items/${itemId}/copy-questions`, { method: "POST", body: JSON.stringify({ from_item_id: fromItemId, attribute_ids: attributeIds }) }),
  adminReorderQuestions: (itemId, attributeIds) =>
    req(`/admin/items/${itemId}/question-order`, { method: "PUT", body: JSON.stringify({ attribute_ids: attributeIds }) }),
  adminSetItemHidden: (itemId, hidden) => req(`/admin/items/${itemId}/hidden`, { method: "PUT", body: JSON.stringify({ hidden }) }),
  adminDeleteSubcategory: (subId, moveToSubId) =>
    req(`/admin/categories/subs/${subId}/delete`, { method: "POST", body: JSON.stringify({ move_to_sub_id: moveToSubId }) }),
  adminAddFollowup: (valueId, payload) => req(`/admin/attribute-values/${valueId}/followups`, { method: "POST", body: JSON.stringify(payload) }),
  adminSetFollowupSettings: (attrId, settings) => req(`/admin/attributes/${attrId}/followup-settings`, { method: "PUT", body: JSON.stringify(settings) }),
  adminReorderFollowups: (attributeIds) => req("/admin/followups-order", { method: "PUT", body: JSON.stringify({ attribute_ids: attributeIds }) }),
  adminSetQuestionDetails: (attrId, patch) => req(`/admin/attributes/${attrId}/details`, { method: "PUT", body: JSON.stringify(patch) }),
  adminReorderUniversal: (attributeIds) => req("/admin/universal-attributes-order", { method: "PUT", body: JSON.stringify({ attribute_ids: attributeIds }) }),
  adminContactFields: () => req("/admin/contact-fields"),
  adminAddContactField: (field) => req("/admin/contact-fields", { method: "POST", body: JSON.stringify(field) }),
  adminUpdateContactField: (id, patch) => req(`/admin/contact-fields/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  adminReorderContactFields: (ids) => req("/admin/contact-fields-order", { method: "PUT", body: JSON.stringify({ ids }) }),
  adminCopyValues: (attrId, fromAttrId) =>
    req(`/admin/attributes/${attrId}/values/copy`, { method: "POST", body: JSON.stringify({ from_attribute_id: fromAttrId }) }),
  adminReorderValues: (attrId, valueIds) =>
    req(`/admin/attributes/${attrId}/values/order`, { method: "PUT", body: JSON.stringify({ value_ids: valueIds }) }),
  adminDeleteValue: (valueId) => req(`/admin/attribute-values/${valueId}`, { method: "DELETE" }),
  adminCreateAttribute: (payload) => req("/admin/attributes", { method: "POST", body: JSON.stringify(payload) }),
  adminSetSorting: (attrId, patch) => req(`/admin/attributes/${attrId}/sorting`, { method: "PUT", body: JSON.stringify(patch) }),
  adminSetValuePin: (valueId, pin) => req(`/admin/attribute-values/${valueId}/pin`, { method: "PUT", body: JSON.stringify({ pin }) }),
  adminRenameAttribute: (attrId, name) =>
    req(`/admin/attributes/${attrId}/name`, { method: "PUT", body: JSON.stringify({ name }) }),
  adminRemoveItemAttribute: (itemId, attrId) => req(`/admin/items/${itemId}/attributes/${attrId}`, { method: "DELETE" }),
  adminDeleteAttribute: (attrId) => req(`/admin/attributes/${attrId}`, { method: "DELETE" }),

  adminCategories: () => req("/admin/categories"),
  adminAddCategory: (name) => req("/admin/categories", { method: "POST", body: JSON.stringify({ name }) }),
  adminRenameCategory: (id, name) => req(`/admin/categories/${id}/name`, { method: "PUT", body: JSON.stringify({ name }) }),
  adminDeleteCategory: (id) => req(`/admin/categories/${id}/delete`, { method: "POST" }),
  adminRenameSubcategory: (id, name) => req(`/admin/subcategories/${id}/name`, { method: "PUT", body: JSON.stringify({ name }) }),
  adminReorderCategories: (ids) => req("/admin/categories-order", { method: "PUT", body: JSON.stringify({ ids }) }),
  adminReorderSubcategories: (ids) => req("/admin/subcategories-order", { method: "PUT", body: JSON.stringify({ ids }) }),
  adminReorderItems: (ids) => req("/admin/items-order", { method: "PUT", body: JSON.stringify({ ids }) }),
  adminMoveItemCategory: (itemId, subId) =>
    req(`/admin/items/${itemId}/category`, { method: "PUT", body: JSON.stringify({ sub_id: subId }) }),
  adminAddSubcategory: (mainId, name) =>
    req(`/admin/categories/${mainId}/subs`, { method: "POST", body: JSON.stringify({ name }) }),
  adminSetItemAliases: (itemId, aliases) => req(`/admin/items/${itemId}/aliases`, { method: "PUT", body: JSON.stringify({ aliases }) }),
  adminSetItemFlags: (itemId, flags) =>
    req(`/admin/items/${itemId}/flags`, { method: "PUT", body: JSON.stringify(flags) }),
  adminCreateItem: (payload) => req("/admin/items", { method: "POST", body: JSON.stringify(payload) }),

  adminOtherAnswers: () => req("/admin/other-answers"),
  adminPromoteOther: (attributeId, text, retroactive) =>
    req("/admin/other-answers/promote", { method: "POST", body: JSON.stringify({ attribute_id: attributeId, text, retroactive }) }),
  adminReassignOtherAnswer: (attributeId, text, valueId) =>
    req("/admin/other-answers/reassign", { method: "POST", body: JSON.stringify({ attribute_id: attributeId, text, value_id: valueId }) }),

  adminOtherItems: () => req("/admin/other-items"),
  adminReassignOtherItem: (reportId, itemId) =>
    req(`/admin/other-items/${reportId}/reassign`, { method: "POST", body: JSON.stringify({ item_id: itemId }) }),
  adminApproveOtherItem: (reportId, subId, name) =>
    req(`/admin/other-items/${reportId}/approve`, { method: "POST", body: JSON.stringify({ sub_id: subId, name }) }),
};
