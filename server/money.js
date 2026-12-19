const FX_SERIES = [
  "FXUSDCAD",
  "FXEURCAD",
  "FXGBPCAD",
  "FXAUDCAD",
  "FXJPYCAD",
  "FXCNYCAD",
  "FXHKDCAD",
  "FXNZDCAD",
  "FXSGDCAD",
  "FXCHFCAD",
  "FXSEKCAD",
  "FXNOKCAD",
  "FXMXNCAD",
  "FXKRWCAD",
  "FXINRCAD",
  "FXBRLCAD",
  "FXZARCAD",
];
const FX_URL = `https://www.bankofcanada.ca/valet/observations/${FX_SERIES.join(",")}/json?recent=1`;

let fxCache = { at: 0, rates: null };

export function parseMoney(text) {
  if (text == null) return null;
  const raw = String(text).trim();
  if (!raw || /^none$/i.test(raw)) return null;
  const match = raw.match(/^([A-Z]{2,3}|US|CA|AU|HK|NZ|SG)?\s*\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
  if (!match) return null;
  const amount = Number(match[2].replace(/,/g, ""));
  if (!Number.isFinite(amount)) return null;
  let currency = (match[1] || "").toUpperCase();
  if (currency === "US") currency = "USD";
  if (currency === "CA") currency = "CAD";
  if (currency === "AU") currency = "AUD";
  if (currency === "HK") currency = "HKD";
  if (currency === "NZ") currency = "NZD";
  if (currency === "SG") currency = "SGD";
  if (!currency && raw.includes("$")) currency = "USD";
  return { amount, currency: currency || null, raw };
}

export function formatCad(amount) {
  if (amount == null || !Number.isFinite(Number(amount))) return "—";
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    currencyDisplay: "narrowSymbol",
  })
    .format(Number(amount))
    .replace("$", "CA$");
}

export async function loadCadRates() {
  const now = Date.now();
  if (fxCache.rates && now - fxCache.at < 6 * 60 * 60 * 1000) {
    return fxCache.rates;
  }
  const res = await fetch(FX_URL, {
    headers: { Accept: "application/json", "User-Agent": "LegoInventoryTracker/1.0" },
  });
  if (!res.ok) {
    throw new Error(`Bank of Canada FX request failed (${res.status})`);
  }
  const data = await res.json();
  const observations = data.observations || [];
  if (!observations.length) throw new Error("Bank of Canada FX response had no observations");

  const rates = { CAD: 1, date: null };
  for (const row of observations) {
    if (row?.d) rates.date = row.d;
    for (const [key, value] of Object.entries(row || {})) {
      if (key === "d" || !value || value.v == null) continue;
      const match = key.match(/^FX([A-Z]{3})CAD$/);
      if (!match) continue;
      const rate = Number(value.v);
      if (Number.isFinite(rate) && rate > 0) rates[match[1]] = rate;
    }
  }
  if (!rates.USD) throw new Error("Bank of Canada FX response did not include USD/CAD");
  fxCache = { at: now, rates };
  return rates;
}

export async function toCad(parsed) {
  if (!parsed) return null;
  if (parsed.currency === "CAD") {
    return {
      cad: roundMoney(parsed.amount),
      converted: false,
      sourceCurrency: "CAD",
      sourceAmount: parsed.amount,
      fxDate: null,
    };
  }
  if (!parsed.currency) return null;
  const rates = await loadCadRates();
  const rate = rates[parsed.currency];
  if (!rate) return null;
  return {
    cad: roundMoney(parsed.amount * rate),
    converted: true,
    sourceCurrency: parsed.currency,
    sourceAmount: parsed.amount,
    fxDate: rates.date,
    fxRate: rate,
  };
}

export function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function cheapestOf(prices) {
  const entries = Object.entries(prices || {}).filter(
    ([, value]) => value != null && Number.isFinite(Number(value))
  );
  if (!entries.length) return { price: null, condition: null };
  entries.sort((a, b) => Number(a[1]) - Number(b[1]));
  return { price: Number(entries[0][1]), condition: entries[0][0] };
}

export function compareToRetail(price, retail) {
  if (price == null || retail == null) return null;
  const amount = Number(price);
  const base = Number(retail);
  if (!Number.isFinite(amount) || !Number.isFinite(base) || base <= 0) return null;
  const delta = roundMoney(amount - base);
  const percent = Math.round((delta / base) * 100);
  return {
    price: roundMoney(amount),
    retail: roundMoney(base),
    delta,
    percent,
    belowRetail: delta < 0,
    atRetail: delta === 0,
    aboveRetail: delta > 0,
  };
}
