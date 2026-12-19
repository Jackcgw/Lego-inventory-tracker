import { bricklinkLinks, cleanTheme, defaultImageUrl, normalizeItemNo, normalizeItemType } from "./ids.js";
import { parseMoney, toCad } from "./money.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BLOCK_PATTERNS = [
  /awsWaf/i,
  /challenge\.js/i,
  /Just a moment/i,
  /cf-browser-verification/i,
  /Attention Required/i,
  /Access Denied/i,
  /captcha/i,
  /unusual traffic/i,
];

function catalogUrl(itemType, itemNo) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  const param = type === "minifig" ? "M" : "S";
  return `https://www.bricklink.com/v2/catalog/catalogitem.page?${param}=${encodeURIComponent(no)}`;
}

function looksBlocked(status, body) {
  if ([401, 403, 405, 429, 503].includes(status)) return true;
  const text = String(body || "");
  return BLOCK_PATTERNS.some((pattern) => pattern.test(text));
}

async function fetchText(url, { accept = "text/html,application/json", referer } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: accept,
        "Accept-Language": "en-CA,en;q=0.9",
        Referer: referer || "https://www.bricklink.com/",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const body = await res.text();
    return { status: res.status, body, ok: res.ok };
  } finally {
    clearTimeout(timer);
  }
}

function extractVarItem(html) {
  const block = html.match(/var\s+_var_item\s*=\s*\{([\s\S]*?)\};/);
  if (!block) return null;
  const src = block[1];
  const read = (key) => {
    const match = src.match(new RegExp(`${key}:\\s*'([^']*)'`)) || src.match(new RegExp(`${key}:\\s*([^,\\n]+)`));
    return match ? String(match[1]).trim().replace(/^'|'$/g, "") : "";
  };
  const idItem = Number(read("idItem"));
  if (!Number.isFinite(idItem) || idItem <= 0) return null;
  return {
    idItem,
    type: read("type"),
    itemno: read("itemno"),
    name: read("strItemName"),
    imageUrl: read("strMainLImgUrl"),
  };
}

function extractYear(html) {
  const linked = html.match(/Year Released:[\s\S]{0,180}?(\d{4})/i);
  if (linked) return Number(linked[1]);
  return null;
}

function extractTheme(html, itemType) {
  const type = normalizeItemType(itemType);
  const catType = type === "minifig" ? "M" : "S";
  const matches = [...html.matchAll(new RegExp(`catalogList\\.asp\\?catType=${catType}[^"]*"[^>]*>([^<]+)`, "gi"))];
  if (!matches.length) return "";
  return cleanTheme(matches[0][1]);
}

function extractPieceCount(html, itemType) {
  const partsMatch = html.match(/>(\d+)\s+Parts</i) || html.match(/(\d+)\s+Parts/i);
  const figsMatch = html.match(/>(\d+)\s+Minifigures</i) || html.match(/(\d+)\s+Minifigures/i);
  const parts = partsMatch ? Number(partsMatch[1]) : null;
  const figs = figsMatch ? Number(figsMatch[1]) : null;
  if (normalizeItemType(itemType) === "minifig") {
    return Number.isFinite(parts) ? parts : null;
  }
  if (Number.isFinite(parts) && Number.isFinite(figs)) return parts + figs;
  if (Number.isFinite(parts)) return parts;
  return null;
}

function absImage(url, itemType, itemNo) {
  if (!url) return defaultImageUrl(itemType, itemNo);
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("http")) return url;
  return defaultImageUrl(itemType, itemNo);
}

function isIncompleteMinifig(description) {
  const text = String(description || "").toLowerCase();
  if (!text) return false;
  if (/\bno cracks?\b/.test(text) && !/\bmissing\b/.test(text) && !/\bincomplete\b/.test(text)) {
    // keep scanning other incomplete signals
  }
  return (
    /\bincomplete\b/.test(text) ||
    /\bmissing\b/.test(text) ||
    /\bparts only\b/.test(text) ||
    /\bnot complete\b/.test(text) ||
    /\bno (head|torso|legs|hair|helmet|cape|weapon|accessories)\b/.test(text) ||
    /\bwithout (head|torso|legs|hair|helmet)\b/.test(text)
  );
}

export function classifyListing(itemType, listing) {
  const type = normalizeItemType(itemType);
  const codeNew = listing.codeNew;
  const codeComplete = listing.codeComplete;
  if (type === "minifig") {
    if (codeNew === "N") return "new";
    if (codeNew === "U") {
      return isIncompleteMinifig(listing.strDesc) ? "used_incomplete" : "used_complete";
    }
    return null;
  }
  if (codeNew === "N" && codeComplete === "S") return "new_sealed";
  if (codeNew === "U" && codeComplete === "C") return "used_complete";
  if (codeNew === "U" && codeComplete === "B") return "used_incomplete";
  return null;
}

async function fetchCatalog(itemType, itemNo) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  const url = catalogUrl(type, no);
  let response;
  try {
    response = await fetchText(url);
  } catch (error) {
    return {
      ok: false,
      status: "network_error",
      message: `Could not reach BrickLink catalog (${error.name === "AbortError" ? "timed out" : error.message}).`,
    };
  }

  if (looksBlocked(response.status, response.body) && !extractVarItem(response.body)) {
    const rate = response.status === 429;
    return {
      ok: false,
      status: rate ? "rate_limited" : "blocked",
      message: rate
        ? "BrickLink rate-limited this lookup. Wait a minute and try again, or enter prices manually."
        : "BrickLink blocked the automatic lookup (Cloudflare/WAF or access check). No prices were invented. Open the Canadian seller link and enter prices manually.",
      httpStatus: response.status,
    };
  }

  if (/Page Not Found/i.test(response.body) || !extractVarItem(response.body)) {
    return {
      ok: false,
      status: "not_found",
      message:
        type === "minifig"
          ? `BrickLink has no minifigure catalog entry for ${no}. Check the ID (for example sw0001a, idea025, col001).`
          : `BrickLink has no set catalog entry for ${no}.`,
      httpStatus: response.status,
    };
  }

  const item = extractVarItem(response.body);
  const expectedType = type === "minifig" ? "M" : "S";
  if (item.type && item.type !== expectedType) {
    return {
      ok: false,
      status: "type_mismatch",
      message: `BrickLink returned a ${item.type} item for ${no}, which does not match the selected type.`,
    };
  }

  return {
    ok: true,
    status: "ok",
    item: {
      itemType: type,
      itemNo: item.itemno || no,
      name: item.name,
      theme: extractTheme(response.body, type),
      year: extractYear(response.body),
      pieceCount: extractPieceCount(response.body, type),
      imageUrl: absImage(item.imageUrl, type, no),
      bricklinkItemId: item.idItem,
    },
  };
}

async function fetchCanadaListings(itemId, referer) {
  const listings = [];
  let page = 1;
  let total = Infinity;
  while (listings.length < total && page <= 10) {
    const url = `https://www.bricklink.com/ajax/clone/catalogifs.ajax?itemid=${itemId}&idColor=-1&loc=CA&rpp=500&pi=${page}`;
    let response;
    try {
      response = await fetchText(url, { accept: "application/json,text/javascript,*/*", referer });
    } catch (error) {
      return {
        ok: false,
        status: "network_error",
        message: `Could not reach BrickLink seller listings (${error.name === "AbortError" ? "timed out" : error.message}).`,
      };
    }
    if (looksBlocked(response.status, response.body) && !response.body.trim().startsWith("{")) {
      return {
        ok: false,
        status: response.status === 429 ? "rate_limited" : "blocked",
        message:
          response.status === 429
            ? "BrickLink rate-limited the Canadian seller lookup. Existing prices were left unchanged."
            : "BrickLink blocked the Canadian seller lookup (Cloudflare/WAF). Existing prices were left unchanged. Enter prices manually if needed.",
      };
    }
    let data;
    try {
      data = JSON.parse(response.body);
    } catch {
      return {
        ok: false,
        status: "blocked",
        message:
          "BrickLink returned a non-JSON seller response, which usually means a bot check. Existing prices were left unchanged.",
      };
    }
    if (data.returnCode !== 0 && data.returnCode !== "0") {
      return {
        ok: false,
        status: "error",
        message: data.returnMessage || "BrickLink seller lookup returned an error.",
      };
    }
    total = Number(data.total_count) || 0;
    const batch = Array.isArray(data.list) ? data.list : [];
    listings.push(...batch);
    if (!batch.length) break;
    page += 1;
  }
  return { ok: true, listings, total };
}

async function lowestCadByCondition(itemType, listings) {
  const buckets = {};
  const skipped = [];
  for (const listing of listings) {
    const condition = classifyListing(itemType, listing);
    if (!condition) continue;
    const parsed = parseMoney(listing.mInvSalePrice);
    if (!parsed) {
      skipped.push({ reason: "unparsed_price", raw: listing.mInvSalePrice, store: listing.strStorename });
      continue;
    }
    let cadInfo;
    try {
      cadInfo = await toCad(parsed);
    } catch (error) {
      skipped.push({
        reason: "fx_unavailable",
        raw: listing.mInvSalePrice,
        store: listing.strStorename,
        message: error.message,
      });
      continue;
    }
    if (!cadInfo) {
      skipped.push({
        reason: "unsupported_currency",
        raw: listing.mInvSalePrice,
        store: listing.strStorename,
      });
      continue;
    }
    const current = buckets[condition];
    if (!current || cadInfo.cad < current.priceCad) {
      buckets[condition] = {
        priceCad: cadInfo.cad,
        converted: cadInfo.converted,
        sourceCurrency: cadInfo.sourceCurrency,
        sourceAmount: cadInfo.sourceAmount,
        fxDate: cadInfo.fxDate,
        store: listing.strStorename,
        sellerCountry: listing.strSellerCountryCode || listing.strSellerCountryName || "CA",
        listingId: listing.idInv,
        quantity: listing.n4Qty,
        nativePrice: listing.mInvSalePrice,
      };
    }
  }
  return { buckets, skipped };
}

export async function lookupBricklink({ itemType, itemNo, includePrices = true }) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  const links = bricklinkLinks(type, no);
  if (!no) {
    return {
      ok: false,
      status: "invalid",
      message: "Enter a set number or minifigure ID.",
      itemType: type,
      itemNo: no,
      links,
    };
  }

  const catalog = await fetchCatalog(type, no);
  if (!catalog.ok) {
    return { ...catalog, itemType: type, itemNo: no, links, prices: null };
  }

  if (!includePrices) {
    return {
      ok: true,
      status: "ok",
      message: `Found ${catalog.item.name} on BrickLink.`,
      itemType: type,
      itemNo: catalog.item.itemNo,
      catalog: catalog.item,
      links,
      prices: null,
      checkedAt: new Date().toISOString(),
    };
  }

  const listings = await fetchCanadaListings(catalog.item.bricklinkItemId, catalogUrl(type, no));
  if (!listings.ok) {
    return {
      ok: false,
      status: listings.status,
      message: listings.message,
      itemType: type,
      itemNo: catalog.item.itemNo,
      catalog: catalog.item,
      links,
      prices: null,
      checkedAt: new Date().toISOString(),
    };
  }

  const { buckets, skipped } = await lowestCadByCondition(type, listings.listings);
  const prices = {
    new: buckets.new?.priceCad ?? buckets.new_sealed?.priceCad ?? null,
    new_sealed: buckets.new_sealed?.priceCad ?? null,
    used_complete: buckets.used_complete?.priceCad ?? null,
    used_incomplete: buckets.used_incomplete?.priceCad ?? null,
  };
  if (type === "set") delete prices.new;
  if (type === "minifig") delete prices.new_sealed;

  const details = type === "minifig"
    ? { new: buckets.new || null, used_complete: buckets.used_complete || null, used_incomplete: buckets.used_incomplete || null }
    : {
        new_sealed: buckets.new_sealed || null,
        used_complete: buckets.used_complete || null,
        used_incomplete: buckets.used_incomplete || null,
      };

  const foundAny = Object.values(prices).some((value) => value != null);
  const skippedNote = skipped.length
    ? ` ${skipped.length} Canadian listing${skipped.length === 1 ? "" : "s"} could not be converted to CAD and ${skipped.length === 1 ? "was" : "were"} skipped.`
    : "";

  return {
    ok: true,
    status: foundAny ? "ok" : "no_listings",
    message: foundAny
      ? `Live BrickLink Canadian seller prices updated.${skippedNote}`
      : `BrickLink catalog lookup succeeded, but no Canadian seller listings were found for the tracked conditions.${skippedNote}`,
    itemType: type,
    itemNo: catalog.item.itemNo,
    catalog: catalog.item,
    links,
    prices,
    priceDetails: details,
    listingCount: listings.total,
    skippedListings: skipped.length,
    checkedAt: new Date().toISOString(),
    source: "live",
  };
}

export { catalogUrl };
