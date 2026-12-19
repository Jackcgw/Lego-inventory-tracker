import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bricklinkLinks, legoLinks, normalizeItemNo } from "../server/ids.js";
import { compareToRetail } from "../server/money.js";
import { classifyListing } from "../server/bricklink.js";
import { postgresSslConfig } from "../server/adapter.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("set numbers gain a -1 suffix and minifig IDs do not", () => {
  assert.equal(normalizeItemNo("set", "21306"), "21306-1");
  assert.equal(normalizeItemNo("set", "21306-1"), "21306-1");
  assert.equal(normalizeItemNo("minifig", "Idea025"), "idea025");
  assert.equal(normalizeItemNo("minifig", "sw0001a"), "sw0001a");
});

test("BrickLink and LEGO.com/ca links use the right catalog format", () => {
  const setLinks = bricklinkLinks("set", "21306");
  assert.equal(setLinks.catalog, "https://www.bricklink.com/v2/catalog/catalogitem.page?S=21306-1");
  assert.equal(setLinks.priceGuide, "https://www.bricklink.com/v2/catalog/catalogitem.page?S=21306-1#T=P");
  assert.match(setLinks.canadaSellers, /S=21306-1#T=S&O=\{"loc":"CA","iconly":0\}/);

  const figLinks = bricklinkLinks("minifig", "idea025");
  assert.equal(figLinks.catalog, "https://www.bricklink.com/v2/catalog/catalogitem.page?M=idea025");
  assert.equal(figLinks.priceGuide, "https://www.bricklink.com/v2/catalog/catalogitem.page?M=idea025#T=P");
  assert.match(figLinks.canadaSellers, /M=idea025#T=S&O=\{"loc":"CA","iconly":0\}/);

  assert.equal(legoLinks("set", "21306").search, "https://www.lego.com/en-ca/search?q=21306");
});

test("21306 baseline prices match the requested retail markup", () => {
  const incomplete = compareToRetail(205, 69.99);
  const complete = compareToRetail(245, 69.99);
  const sealed = compareToRetail(299, 69.99);
  assert.equal(incomplete.delta, 135.01);
  assert.equal(incomplete.percent, 193);
  assert.equal(complete.delta, 175.01);
  assert.equal(complete.percent, 250);
  assert.equal(sealed.delta, 229.01);
  assert.equal(sealed.percent, 327);
  assert.equal(incomplete.aboveRetail, true);
});

test("Render Postgres URLs enable SSL while local URLs do not", () => {
  assert.deepEqual(postgresSslConfig("postgres://lego:secret@dpg-example.render.com/lego_inventory"), {
    rejectUnauthorized: false,
  });
  assert.equal(postgresSslConfig("postgres://lego:secret@localhost:5432/lego_inventory"), false);
  assert.equal(postgresSslConfig("postgres://lego:secret@127.0.0.1:5432/lego_inventory?sslmode=disable"), false);
});

test("listing classification keeps sealed, complete, and incomplete separate", () => {
  assert.equal(classifyListing("set", { codeNew: "N", codeComplete: "S" }), "new_sealed");
  assert.equal(classifyListing("set", { codeNew: "U", codeComplete: "C" }), "used_complete");
  assert.equal(classifyListing("set", { codeNew: "U", codeComplete: "B" }), "used_incomplete");
  assert.equal(classifyListing("minifig", { codeNew: "N", codeComplete: "X" }), "new");
  assert.equal(classifyListing("minifig", { codeNew: "U", codeComplete: "X", strDesc: "Nice figure" }), "used_complete");
  assert.equal(
    classifyListing("minifig", { codeNew: "U", codeComplete: "X", strDesc: "Missing helmet" }),
    "used_incomplete"
  );
});

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lego-inventory-"));
const port = 3900 + Math.floor(Math.random() * 200);
let child;

async function waitForHealth() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return;
    } catch {
      // server still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Server did not start");
}

before(async () => {
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_DIR: tmpDir,
    DB_PATH: path.join(tmpDir, "test.db"),
  };
  delete env.DATABASE_URL;
  child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env,
    stdio: "pipe",
  });
  await waitForHealth();
});

after(() => {
  child?.kill("SIGTERM");
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function api(pathname, options = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  return { res, data };
}

test("health endpoint reports SQLite fallback storage", async () => {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  const data = await res.json();
  assert.equal(res.ok, true);
  assert.equal(data.ok, true);
  assert.equal(data.storage, "sqlite");
});

test("seeds Yellow Submarine on the wishlist and leaves owned empty", async () => {
  const { data } = await api("/api/state");
  assert.equal(data.owned.length, 0);
  assert.equal(data.wishlist.length, 1);
  const item = data.wishlist[0];
  assert.equal(item.itemNo, "21306-1");
  assert.equal(item.name, "Yellow Submarine");
  assert.equal(item.theme, "Ideas");
  assert.equal(item.year, 2016);
  assert.equal(item.pieceCount, 553);
  assert.equal(item.priority, "high");
  assert.equal(item.prices.used_incomplete, 205);
  assert.equal(item.prices.used_complete, 245);
  assert.equal(item.prices.new_sealed, 299);
  assert.equal(item.priceMeta.used_incomplete.source, "baseline");
  assert.equal(item.retailPriceCad, 69.99);
  assert.equal(item.isRetired, true);
  assert.equal(item.retiredYear, "Dec 2017");
  assert.equal(item.legoUrl, "https://www.lego.com/en-ca/product/yellow-submarine-21306");
  assert.equal(item.retailComparisons.used_incomplete.delta, 135.01);
  assert.equal(item.retailComparisons.used_incomplete.percent, 193);
  assert.equal(item.retailComparisons.used_complete.percent, 250);
  assert.equal(item.retailComparisons.new_sealed.percent, 327);
  assert.equal(data.summary.ownedCount, 0);
  assert.equal(data.summary.wishlistSets, 1);
  assert.equal(data.summary.cheapestWishlist.price, 205);
});

test("owned and wishlist support minifigures and persist retail fields", async () => {
  const created = await api("/api/owned", {
    method: "POST",
    body: {
      itemType: "minifig",
      itemNo: "idea025",
      name: "The Beatles - John",
      theme: "Ideas",
      year: 2016,
      condition: "used_complete",
      pricePaid: 40,
      retailPriceCad: 0,
    },
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.data.item.itemNo, "idea025");
  assert.equal(created.data.item.itemType, "minifig");

  const wish = await api("/api/wishlist", {
    method: "POST",
    body: {
      itemType: "minifig",
      itemNo: "col001",
      name: "Tribal Hunter",
      priority: "low",
      prices: { new: 12, used_complete: 8, used_incomplete: 5 },
    },
  });
  assert.equal(wish.res.status, 201);
  assert.equal(wish.data.item.itemNo, "col001");
  assert.equal(wish.data.item.retailPriceCad, null);

  const moved = await api(`/api/wishlist/${wish.data.item.id}/move-to-owned`, {
    method: "POST",
    body: { condition: "used_complete", pricePaid: 8 },
  });
  assert.equal(moved.data.item.itemNo, "col001");

  const state = await api("/api/state");
  assert.equal(state.data.summary.ownedMinifigs, 2);
  assert.equal(state.data.wishlist.some((item) => item.itemNo === "col001"), false);
});

test("JSON export and import round-trip inventory", async () => {
  const exported = await fetch(`http://127.0.0.1:${port}/api/export.json`);
  const backup = await exported.json();
  assert.ok(backup.wishlist.length >= 1);
  const imported = await api("/api/import?mode=merge", { method: "POST", body: backup });
  assert.equal(imported.data.ok, true);
});
