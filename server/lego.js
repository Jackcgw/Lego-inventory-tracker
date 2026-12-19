import { legoLinks, legoSearchQuery, normalizeItemNo, normalizeItemType } from "./ids.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function looksBlocked(status, body) {
  if ([401, 403, 429, 503].includes(status)) return true;
  return /Just a moment|cf-browser-verification|Attention Required|challenge-platform/i.test(String(body || ""));
}

function parseCadPrice(html) {
  const patterns = [
    /"price"\s*:\s*"?(?:CAD)?\s*([0-9]+(?:\.[0-9]{2})?)"?/i,
    /([0-9]+(?:\.[0-9]{2})?)\s*CAD/,
    /CAD\s*\$?\s*([0-9]+(?:\.[0-9]{2})?)/i,
    /CA\$\s*([0-9]+(?:\.[0-9]{2})?)/i,
  ];
  for (const pattern of patterns) {
    const match = String(html).match(pattern);
    if (match) {
      const amount = Number(match[1]);
      if (Number.isFinite(amount) && amount > 0) return amount;
    }
  }
  return null;
}

function parseRetired(html) {
  return /Retired Product|This product has retired|retired product/i.test(String(html || ""));
}

async function fetchPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-CA,en;q=0.9",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const body = await res.text();
    return { status: res.status, body, url: res.url || url };
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupLegoRetail({ itemType, itemNo, legoUrl }) {
  const type = normalizeItemType(itemType);
  const no = normalizeItemNo(type, itemNo);
  const links = legoLinks(type, no, legoUrl);
  const target = String(legoUrl || "").trim() || links.search;
  if (!no && !legoUrl) {
    return {
      ok: false,
      status: "invalid",
      message: "Enter a set number or minifigure ID before fetching LEGO.com/ca.",
      links,
    };
  }

  let response;
  try {
    response = await fetchPage(target);
  } catch (error) {
    return {
      ok: false,
      status: "network_error",
      message: `Could not reach LEGO.com/ca (${error.name === "AbortError" ? "timed out" : error.message}). Enter the retail price manually.`,
      links,
    };
  }

  if (looksBlocked(response.status, response.body)) {
    return {
      ok: false,
      status: response.status === 429 ? "rate_limited" : "blocked",
      message:
        "LEGO.com/ca blocked the automatic retail lookup (Cloudflare). No retail price was invented. Open the LEGO.com/ca link and enter the verified CAD price manually.",
      links,
      httpStatus: response.status,
    };
  }

  const price = parseCadPrice(response.body);
  const retired = parseRetired(response.body);
  if (price == null) {
    return {
      ok: false,
      status: "not_found",
      message:
        "LEGO.com/ca loaded, but a verified CAD retail price could not be read from the page. Enter the price manually if you can confirm it.",
      links,
      isRetired: retired || null,
      legoUrl: response.url,
    };
  }

  return {
    ok: true,
    status: "ok",
    message: `Verified LEGO.com/ca retail price CA$${price.toFixed(2)}.`,
    retailPriceCad: price,
    isRetired: retired,
    legoUrl: response.url,
    query: legoSearchQuery(type, no),
    links: legoLinks(type, no, response.url),
    source: "lego.com/ca",
  };
}
