import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { lookupBricklink } from "./bricklink.js";
import { parseCsv, toCsv } from "./csv.js";
import { createStore, openDatabase } from "./db.js";
import { normalizeItemType } from "./ids.js";
import { lookupLegoRetail } from "./lego.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "inventory.db");
const PORT = Number(process.env.PORT) || 3847;

const db = await openDatabase({
  databaseUrl: process.env.DATABASE_URL,
  dbPath: DB_PATH,
});
const store = createStore(db);
await store.seedIfEmpty();

const app = express();
app.use(express.json({ limit: "4mb" }));
app.use(express.text({ type: ["text/csv", "text/plain"], limit: "4mb" }));
app.use(express.static(path.join(ROOT, "public")));

function sendError(res, error) {
  const status = error.status || 500;
  res.status(status).json({ ok: false, error: error.message || "Unexpected server error." });
}

function healthPayload() {
  return {
    ok: true,
    currency: "CAD",
    location: "Toronto, Canada",
    storage: store.dialect,
  };
}

app.get("/health", (_req, res) => {
  res.json(healthPayload());
});

app.get("/api/health", (_req, res) => {
  res.json(healthPayload());
});

app.get("/api/state", async (_req, res) => {
  try {
    res.json({
      ok: true,
      owned: await store.listOwned(),
      wishlist: await store.listWishlist(),
      summary: await store.summary(),
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/summary", async (_req, res) => {
  try {
    res.json({ ok: true, summary: await store.summary() });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/owned", async (_req, res) => {
  try {
    res.json({ ok: true, items: await store.listOwned() });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/owned", async (req, res) => {
  try {
    res.status(201).json({ ok: true, item: await store.insertOwned(req.body || {}) });
  } catch (error) {
    sendError(res, error);
  }
});

app.put("/api/owned/:id", async (req, res) => {
  try {
    res.json({ ok: true, item: await store.updateOwned(Number(req.params.id), req.body || {}) });
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/owned/:id", async (req, res) => {
  try {
    res.json(await store.deleteOwned(Number(req.params.id)));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/wishlist", async (_req, res) => {
  try {
    res.json({ ok: true, items: await store.listWishlist() });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/wishlist", async (req, res) => {
  try {
    res.status(201).json({ ok: true, item: await store.insertWishlist(req.body || {}) });
  } catch (error) {
    sendError(res, error);
  }
});

app.put("/api/wishlist/:id", async (req, res) => {
  try {
    res.json({ ok: true, item: await store.updateWishlist(Number(req.params.id), req.body || {}) });
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/wishlist/:id", async (req, res) => {
  try {
    res.json(await store.deleteWishlist(Number(req.params.id)));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/wishlist/:id/move-to-owned", async (req, res) => {
  try {
    res.json({ ok: true, item: await store.moveWishlistToOwned(Number(req.params.id), req.body || {}) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/lego/lookup", async (req, res) => {
  try {
    const result = await lookupLegoRetail({
      itemType: req.body?.itemType,
      itemNo: req.body?.itemNo,
      legoUrl: req.body?.legoUrl,
    });
    res.status(result.status === "invalid" ? 400 : 200).json(result);
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/bricklink/lookup", async (req, res) => {
  try {
    const result = await lookupBricklink({
      itemType: req.body?.itemType,
      itemNo: req.body?.itemNo,
      includePrices: req.body?.includePrices !== false,
    });
    res.status(result.ok ? 200 : result.status === "invalid" ? 400 : 200).json(result);
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/wishlist/:id/refresh", async (req, res) => {
  try {
    const item = await store.getWishlist(Number(req.params.id));
    if (!item) {
      res.status(404).json({ ok: false, error: "Wishlist item not found." });
      return;
    }
    const lookup = await lookupBricklink({
      itemType: item.itemType,
      itemNo: item.itemNo,
      includePrices: true,
    });
    const updated = await store.applyLivePrices(item.id, lookup);
    res.json({ ok: lookup.ok, lookup, item: updated });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/wishlist/refresh-all", async (_req, res) => {
  try {
    const items = await store.listWishlist();
    const results = [];
    for (const item of items) {
      const lookup = await lookupBricklink({
        itemType: item.itemType,
        itemNo: item.itemNo,
        includePrices: true,
      });
      const updated = await store.applyLivePrices(item.id, lookup);
      results.push({ id: item.id, ok: lookup.ok, status: lookup.status, message: lookup.message, item: updated });
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    res.json({
      ok: true,
      results,
      summary: await store.summary(),
      wishlist: await store.listWishlist(),
    });
  } catch (error) {
    sendError(res, error);
  }
});

const OWNED_CSV_HEADERS = [
  "itemType",
  "itemNo",
  "name",
  "theme",
  "year",
  "pieceCount",
  "condition",
  "hasBox",
  "hasInstructions",
  "pricePaid",
  "purchaseDate",
  "retailPriceCad",
  "isRetired",
  "retiredYear",
  "legoUrl",
  "imageUrl",
  "notes",
];

const WISHLIST_CSV_HEADERS = [
  "itemType",
  "itemNo",
  "name",
  "theme",
  "year",
  "pieceCount",
  "priority",
  "targetPrice",
  "priceNew",
  "priceUsedComplete",
  "priceUsedIncomplete",
  "priceNewSource",
  "priceUsedCompleteSource",
  "priceUsedIncompleteSource",
  "lastPriceCheckAt",
  "retailPriceCad",
  "isRetired",
  "retiredYear",
  "legoUrl",
  "imageUrl",
  "notes",
];

function wishlistCsvRows(items) {
  return items.map((item) => ({
    itemType: item.itemType,
    itemNo: item.itemNo,
    name: item.name,
    theme: item.theme,
    year: item.year,
    pieceCount: item.pieceCount,
    priority: item.priority,
    targetPrice: item.targetPrice,
    priceNew: item.itemType === "minifig" ? item.prices.new : item.prices.new_sealed,
    priceUsedComplete: item.prices.used_complete,
    priceUsedIncomplete: item.prices.used_incomplete,
    priceNewSource: item.itemType === "minifig" ? item.priceMeta.new?.source : item.priceMeta.new_sealed?.source,
    priceUsedCompleteSource: item.priceMeta.used_complete?.source,
    priceUsedIncompleteSource: item.priceMeta.used_incomplete?.source,
    lastPriceCheckAt: item.lastPriceCheckAt,
    retailPriceCad: item.retailPriceCad,
    isRetired: item.isRetired,
    retiredYear: item.retiredYear,
    legoUrl: item.legoUrl,
    imageUrl: item.imageUrl,
    notes: item.notes,
  }));
}

app.get("/api/export.json", async (_req, res) => {
  try {
    const data = await store.exportData();
    res.setHeader("Content-Disposition", 'attachment; filename="lego-inventory-backup.json"');
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/export.csv", async (req, res) => {
  try {
    const list = String(req.query.list || "wishlist");
    if (list === "owned") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="lego-owned.csv"');
      res.send(toCsv(await store.listOwned(), OWNED_CSV_HEADERS));
      return;
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="lego-wishlist.csv"');
    res.send(toCsv(wishlistCsvRows(await store.listWishlist()), WISHLIST_CSV_HEADERS));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/import", async (req, res) => {
  try {
    const mode = req.query.mode === "replace" || req.body?.mode === "replace" ? "replace" : "merge";
    const contentType = String(req.headers["content-type"] || "");
    if (contentType.includes("application/json") && (req.body?.owned || req.body?.wishlist)) {
      const result = await store.importData(req.body, { mode });
      res.json({ ok: true, result, summary: await store.summary() });
      return;
    }

    const list = String(req.query.list || req.body?.list || "wishlist");
    const csvText = typeof req.body === "string" ? req.body : req.body?.csv;
    if (!csvText) {
      res.status(400).json({ ok: false, error: "Provide a JSON backup or CSV text to import." });
      return;
    }
    const rows = parseCsv(csvText);
    const payload =
      list === "owned"
        ? { owned: rows, wishlist: [] }
        : {
            owned: [],
            wishlist: rows.map((row) => ({
              ...row,
              itemType: normalizeItemType(row.itemType),
              prices: {
                new: row.priceNew,
                new_sealed: row.priceNew,
                used_complete: row.priceUsedComplete,
                used_incomplete: row.priceUsedIncomplete,
              },
            })),
          };
    const result = await store.importData(payload, { mode });
    res.json({ ok: true, result, summary: await store.summary() });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(ROOT, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`LEGO Inventory Tracker running at http://0.0.0.0:${PORT} (${store.dialect})`);
});
