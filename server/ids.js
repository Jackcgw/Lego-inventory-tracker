const SET_CONDITIONS = ["new_sealed", "used_complete", "used_incomplete"];
const MINIFIG_CONDITIONS = ["new", "used_complete", "used_incomplete"];
const PRIORITIES = ["high", "medium", "low"];
const ITEM_TYPES = ["set", "minifig"];

export function normalizeItemType(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (["minifig", "minifigure", "minifigures", "m", "fig"].includes(raw)) {
    return "minifig";
  }
  return "set";
}

export function normalizeItemNo(itemType, value) {
  const type = normalizeItemType(itemType);
  let raw = String(value || "").trim();
  if (!raw) return "";

  if (type === "minifig") {
    raw = raw.replace(/^M=/i, "").trim();
    return raw.toLowerCase();
  }

  raw = raw.replace(/^S=/i, "").trim();
  raw = raw.replace(/\s+/g, "");
  if (!raw) return "";
  if (!/-\d+$/.test(raw)) {
    raw = `${raw}-1`;
  }
  return raw;
}

export function bricklinkLinks(itemType, itemNo) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  const param = type === "minifig" ? "M" : "S";
  const base = `https://www.bricklink.com/v2/catalog/catalogitem.page?${param}=${encodeURIComponent(no)}`;
  return {
    catalog: base,
    priceGuide: `${base}#T=P`,
    canadaSellers: `${base}#T=S&O={"loc":"CA","iconly":0}`,
  };
}

export function legoSearchQuery(itemType, itemNo) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  if (!no) return "";
  if (type === "set") return no.replace(/-\d+$/, "");
  return no;
}

export function legoLinks(itemType, itemNo, storedUrl = "") {
  const query = legoSearchQuery(itemType, itemNo);
  const search = query
    ? `https://www.lego.com/en-ca/search?q=${encodeURIComponent(query)}`
    : "https://www.lego.com/en-ca";
  const product = String(storedUrl || "").trim();
  return {
    search,
    product: product || null,
    primary: product || search,
  };
}

export function defaultImageUrl(itemType, itemNo) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  if (!no) return "";
  if (type === "minifig") {
    return `https://img.bricklink.com/ItemImage/MN/0/${no}.png`;
  }
  return `https://img.bricklink.com/ItemImage/SN/0/${no}.png`;
}

export function conditionsFor(itemType) {
  return normalizeItemType(itemType) === "minifig" ? MINIFIG_CONDITIONS : SET_CONDITIONS;
}

export function isValidCondition(itemType, condition) {
  return conditionsFor(itemType).includes(condition);
}

export function isValidPriority(priority) {
  return PRIORITIES.includes(priority);
}

export function isValidItemType(itemType) {
  return ITEM_TYPES.includes(itemType);
}

export function conditionLabel(itemType, condition) {
  const type = normalizeItemType(itemType);
  if (type === "minifig") {
    if (condition === "new") return "New";
    if (condition === "used_complete") return "Used (Complete)";
    if (condition === "used_incomplete") return "Used (Incomplete)";
  }
  if (condition === "new_sealed") return "New Sealed";
  if (condition === "used_complete") return "Used Complete";
  if (condition === "used_incomplete") return "Used Incomplete";
  return condition || "";
}

export function cleanTheme(theme) {
  if (!theme) return "";
  return String(theme)
    .replace(/^LEGO\s+/i, "")
    .replace(/\s+\(CUUSOO\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export { SET_CONDITIONS, MINIFIG_CONDITIONS, PRIORITIES, ITEM_TYPES };
