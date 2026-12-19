import {
  bricklinkLinks,
  conditionsFor,
  defaultImageUrl,
  isValidCondition,
  isValidItemType,
  isValidPriority,
  legoLinks,
  normalizeItemNo,
  normalizeItemType,
} from "./ids.js";
import { cheapestOf, compareToRetail, roundMoney } from "./money.js";
import { openDatabase } from "./adapter.js";

function nowIso() {
  return new Date().toISOString();
}

function toNumber(value) {
  if (value === "" || value == null) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toInt(value) {
  const num = toNumber(value);
  return num == null ? null : Math.round(num);
}

function toBool(value) {
  if (value === "" || value == null) return null;
  if (typeof value === "boolean") return value;
  const raw = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "y"].includes(raw)) return true;
  if (["0", "false", "no", "n"].includes(raw)) return false;
  return null;
}

function boolToDb(value) {
  if (value == null) return null;
  return value ? 1 : 0;
}

function dbToBool(value) {
  if (value == null) return null;
  return Boolean(value);
}

function isUniqueError(error) {
  return error?.code === "23505" || String(error?.message || "").includes("UNIQUE");
}

function retailMeta(row, itemType, itemNo) {
  return {
    retailPriceCad: toNumber(row.retail_price_cad),
    isRetired: dbToBool(row.is_retired) || false,
    retiredYear: row.retired_year || "",
    legoUrl: row.lego_url || "",
    legoLinks: legoLinks(itemType, itemNo, row.lego_url),
    retailLabel: dbToBool(row.is_retired) ? "Original LEGO Retail (CA$)" : "LEGO Retail (CA$)",
  };
}

function mapOwned(row) {
  if (!row) return null;
  const itemType = row.item_type;
  const itemNo = row.item_no;
  return {
    id: Number(row.id),
    itemType,
    itemNo,
    name: row.name,
    theme: row.theme || "",
    year: toInt(row.year),
    pieceCount: toInt(row.piece_count),
    condition: row.condition,
    hasBox: dbToBool(row.has_box),
    hasInstructions: dbToBool(row.has_instructions),
    pricePaid: toNumber(row.price_paid),
    purchaseDate: row.purchase_date || "",
    imageUrl: row.image_url || defaultImageUrl(itemType, itemNo),
    notes: row.notes || "",
    ...retailMeta(row, itemType, itemNo),
    paidVsRetail: compareToRetail(row.price_paid, row.retail_price_cad),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    links: bricklinkLinks(itemType, itemNo),
  };
}

function priceFields(itemType) {
  return normalizeItemType(itemType) === "minifig"
    ? [
        ["new", "price_new", "price_new_source", "price_new_checked_at"],
        ["used_complete", "price_used_complete", "price_used_complete_source", "price_used_complete_checked_at"],
        ["used_incomplete", "price_used_incomplete", "price_used_incomplete_source", "price_used_incomplete_checked_at"],
      ]
    : [
        ["new_sealed", "price_new", "price_new_source", "price_new_checked_at"],
        ["used_complete", "price_used_complete", "price_used_complete_source", "price_used_complete_checked_at"],
        ["used_incomplete", "price_used_incomplete", "price_used_incomplete_source", "price_used_incomplete_checked_at"],
      ];
}

function mapWishlist(row) {
  if (!row) return null;
  const itemType = row.item_type;
  const itemNo = row.item_no;
  const prices = {};
  const priceMeta = {};
  const retailComparisons = {};
  for (const [condition, priceCol, sourceCol, checkedCol] of priceFields(itemType)) {
    prices[condition] = toNumber(row[priceCol]);
    priceMeta[condition] = {
      price: toNumber(row[priceCol]),
      source: row[sourceCol] || null,
      checkedAt: row[checkedCol] || null,
    };
    retailComparisons[condition] = compareToRetail(row[priceCol], row.retail_price_cad);
  }
  const cheapest = cheapestOf(prices);
  const target = toNumber(row.target_price);
  const atOrBelowTarget =
    cheapest.price != null && target != null ? cheapest.price <= Number(target) : false;
  const savings =
    cheapest.price != null && target != null ? roundMoney(Number(target) - cheapest.price) : null;
  const newCondition = itemType === "minifig" ? "new" : "new_sealed";

  return {
    id: Number(row.id),
    itemType,
    itemNo,
    name: row.name,
    theme: row.theme || "",
    year: toInt(row.year),
    pieceCount: toInt(row.piece_count),
    priority: row.priority,
    targetPrice: target,
    prices,
    priceMeta,
    cheapestPrice: cheapest.price,
    cheapestCondition: cheapest.condition,
    atOrBelowTarget,
    savingsVsTarget: savings,
    lastPriceCheckAt: row.last_price_check_at,
    lastPriceCheckStatus: row.last_price_check_status,
    lastPriceCheckMessage: row.last_price_check_message,
    imageUrl: row.image_url || defaultImageUrl(itemType, itemNo),
    notes: row.notes || "",
    ...retailMeta(row, itemType, itemNo),
    retailComparisons,
    cheapestVsRetail: compareToRetail(cheapest.price, row.retail_price_cad),
    newVsRetail: compareToRetail(prices[newCondition], row.retail_price_cad),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    links: bricklinkLinks(itemType, itemNo),
  };
}

function validateOwned(input, { partial = false } = {}) {
  const itemType = input.itemType != null ? normalizeItemType(input.itemType) : undefined;
  const errors = [];
  if (!partial || input.itemType != null) {
    if (!isValidItemType(itemType)) errors.push("Item type must be Set or Minifigure.");
  }
  const type = itemType || "set";
  const itemNo = input.itemNo != null ? normalizeItemNo(type, input.itemNo) : undefined;
  if (!partial || input.itemNo != null) {
    if (!itemNo) errors.push("Item number is required.");
  }
  if (!partial || input.name != null) {
    if (!String(input.name || "").trim()) errors.push("Name is required.");
  }
  if (!partial || input.condition != null) {
    if (!isValidCondition(type, input.condition)) {
      errors.push(
        type === "minifig"
          ? "Condition must be New, Used (Complete), or Used (Incomplete)."
          : "Condition must be New Sealed, Used Complete, or Used Incomplete."
      );
    }
  }
  return { errors, itemType: type, itemNo };
}

function validateWishlist(input, { partial = false } = {}) {
  const itemType = input.itemType != null ? normalizeItemType(input.itemType) : undefined;
  const errors = [];
  if (!partial || input.itemType != null) {
    if (!isValidItemType(itemType)) errors.push("Item type must be Set or Minifigure.");
  }
  const type = itemType || "set";
  const itemNo = input.itemNo != null ? normalizeItemNo(type, input.itemNo) : undefined;
  if (!partial || input.itemNo != null) {
    if (!itemNo) errors.push("Item number is required.");
  }
  if (!partial || input.name != null) {
    if (!String(input.name || "").trim()) errors.push("Name is required.");
  }
  if (input.priority != null && !isValidPriority(input.priority)) {
    errors.push("Priority must be High, Medium, or Low.");
  }
  return { errors, itemType: type, itemNo };
}

function retailInput(input, existing = {}) {
  return {
    retailPriceCad: input.retailPriceCad !== undefined ? toNumber(input.retailPriceCad) : toNumber(existing.retail_price_cad),
    isRetired: input.isRetired !== undefined ? Boolean(toBool(input.isRetired)) : Boolean(existing.is_retired),
    retiredYear:
      input.retiredYear !== undefined ? String(input.retiredYear || "").trim() : existing.retired_year || "",
    legoUrl: input.legoUrl !== undefined ? String(input.legoUrl || "").trim() : existing.lego_url || "",
  };
}

export function createStore(db) {
  async function listOwned() {
    const rows = await db.all("SELECT * FROM owned ORDER BY created_at DESC, id DESC");
    return rows.map(mapOwned);
  }

  async function listWishlist() {
    const rows = await db.all("SELECT * FROM wishlist ORDER BY created_at DESC, id DESC");
    return rows.map(mapWishlist);
  }

  async function getOwned(id) {
    return mapOwned(await db.get("SELECT * FROM owned WHERE id = ?", [id]));
  }

  async function getWishlist(id) {
    return mapWishlist(await db.get("SELECT * FROM wishlist WHERE id = ?", [id]));
  }

  async function insertOwned(input) {
    const { errors, itemType, itemNo } = validateOwned(input);
    if (errors.length) {
      const error = new Error(errors.join(" "));
      error.status = 400;
      throw error;
    }
    const stamp = nowIso();
    const retail = retailInput(input);
    try {
      const inserted = await db.get(
        `INSERT INTO owned (
          item_type, item_no, name, theme, year, piece_count, condition,
          has_box, has_instructions, price_paid, purchase_date, image_url, notes,
          retail_price_cad, is_retired, retired_year, lego_url,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id`,
        [
          itemType,
          itemNo,
          String(input.name).trim(),
          String(input.theme || "").trim(),
          toInt(input.year),
          toInt(input.pieceCount),
          input.condition,
          itemType === "minifig" ? boolToDb(toBool(input.hasBox)) : boolToDb(Boolean(input.hasBox)),
          itemType === "minifig" ? boolToDb(toBool(input.hasInstructions)) : boolToDb(Boolean(input.hasInstructions)),
          toNumber(input.pricePaid),
          input.purchaseDate || null,
          String(input.imageUrl || "").trim() || defaultImageUrl(itemType, itemNo),
          String(input.notes || "").trim(),
          retail.retailPriceCad,
          boolToDb(retail.isRetired),
          retail.retiredYear || null,
          retail.legoUrl || null,
          stamp,
          stamp,
        ]
      );
      return getOwned(Number(inserted.id));
    } catch (error) {
      if (isUniqueError(error)) {
        const dup = new Error("That item is already in Owned.");
        dup.status = 409;
        throw dup;
      }
      throw error;
    }
  }

  async function updateOwned(id, input) {
    const existing = await db.get("SELECT * FROM owned WHERE id = ?", [id]);
    if (!existing) {
      const error = new Error("Owned item not found.");
      error.status = 404;
      throw error;
    }
    const merged = {
      itemType: input.itemType ?? existing.item_type,
      itemNo: input.itemNo ?? existing.item_no,
      name: input.name ?? existing.name,
      theme: input.theme ?? existing.theme,
      year: input.year ?? existing.year,
      pieceCount: input.pieceCount ?? existing.piece_count,
      condition: input.condition ?? existing.condition,
      hasBox: input.hasBox ?? dbToBool(existing.has_box),
      hasInstructions: input.hasInstructions ?? dbToBool(existing.has_instructions),
      pricePaid: input.pricePaid ?? existing.price_paid,
      purchaseDate: input.purchaseDate ?? existing.purchase_date,
      imageUrl: input.imageUrl ?? existing.image_url,
      notes: input.notes ?? existing.notes,
    };
    const { errors, itemType, itemNo } = validateOwned(merged);
    if (errors.length) {
      const error = new Error(errors.join(" "));
      error.status = 400;
      throw error;
    }
    const retail = retailInput(input, existing);
    try {
      await db.run(
        `UPDATE owned SET
          item_type = ?, item_no = ?, name = ?, theme = ?, year = ?, piece_count = ?,
          condition = ?, has_box = ?, has_instructions = ?, price_paid = ?, purchase_date = ?,
          image_url = ?, notes = ?, retail_price_cad = ?, is_retired = ?, retired_year = ?,
          lego_url = ?, updated_at = ?
        WHERE id = ?`,
        [
          itemType,
          itemNo,
          String(merged.name).trim(),
          String(merged.theme || "").trim(),
          toInt(merged.year),
          toInt(merged.pieceCount),
          merged.condition,
          itemType === "minifig" ? boolToDb(toBool(merged.hasBox)) : boolToDb(Boolean(merged.hasBox)),
          itemType === "minifig"
            ? boolToDb(toBool(merged.hasInstructions))
            : boolToDb(Boolean(merged.hasInstructions)),
          toNumber(merged.pricePaid),
          merged.purchaseDate || null,
          String(merged.imageUrl || "").trim() || defaultImageUrl(itemType, itemNo),
          String(merged.notes || "").trim(),
          retail.retailPriceCad,
          boolToDb(retail.isRetired),
          retail.retiredYear || null,
          retail.legoUrl || null,
          nowIso(),
          id,
        ]
      );
    } catch (error) {
      if (isUniqueError(error)) {
        const dup = new Error("That item is already in Owned.");
        dup.status = 409;
        throw dup;
      }
      throw error;
    }
    return getOwned(id);
  }

  async function deleteOwned(id) {
    const result = await db.run("DELETE FROM owned WHERE id = ?", [id]);
    if (!result.changes) {
      const error = new Error("Owned item not found.");
      error.status = 404;
      throw error;
    }
    return { ok: true };
  }

  function priceValueFor(input, condition) {
    if (input.prices && input.prices[condition] !== undefined) return toNumber(input.prices[condition]);
    if (condition === "new" || condition === "new_sealed") {
      if (input.priceNew !== undefined) return toNumber(input.priceNew);
      if (input.priceNewSealed !== undefined) return toNumber(input.priceNewSealed);
    }
    if (condition === "used_complete" && input.priceUsedComplete !== undefined) {
      return toNumber(input.priceUsedComplete);
    }
    if (condition === "used_incomplete" && input.priceUsedIncomplete !== undefined) {
      return toNumber(input.priceUsedIncomplete);
    }
    return undefined;
  }

  async function insertWishlist(input) {
    const { errors, itemType, itemNo } = validateWishlist(input);
    if (errors.length) {
      const error = new Error(errors.join(" "));
      error.status = 400;
      throw error;
    }
    const stamp = nowIso();
    const source = input.priceSource || "manual";
    const prices = {};
    for (const condition of conditionsFor(itemType)) {
      prices[condition] = priceValueFor(input, condition) ?? null;
    }
    const newPrice = itemType === "minifig" ? prices.new : prices.new_sealed;
    const retail = retailInput(input);
    try {
      const inserted = await db.get(
        `INSERT INTO wishlist (
          item_type, item_no, name, theme, year, piece_count, priority, target_price,
          price_new, price_used_complete, price_used_incomplete,
          price_new_source, price_used_complete_source, price_used_incomplete_source,
          price_new_checked_at, price_used_complete_checked_at, price_used_incomplete_checked_at,
          last_price_check_at, last_price_check_status, last_price_check_message,
          image_url, notes, retail_price_cad, is_retired, retired_year, lego_url,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id`,
        [
          itemType,
          itemNo,
          String(input.name).trim(),
          String(input.theme || "").trim(),
          toInt(input.year),
          toInt(input.pieceCount),
          input.priority || "medium",
          toNumber(input.targetPrice),
          newPrice,
          prices.used_complete,
          prices.used_incomplete,
          newPrice != null ? source : null,
          prices.used_complete != null ? source : null,
          prices.used_incomplete != null ? source : null,
          newPrice != null ? input.priceCheckedAt || stamp : null,
          prices.used_complete != null ? input.priceCheckedAt || stamp : null,
          prices.used_incomplete != null ? input.priceCheckedAt || stamp : null,
          input.lastPriceCheckAt || (newPrice != null || prices.used_complete != null || prices.used_incomplete != null ? stamp : null),
          input.lastPriceCheckStatus || (source === "baseline" ? "baseline" : source === "live" ? "ok" : newPrice != null || prices.used_complete != null || prices.used_incomplete != null ? "manual" : null),
          input.lastPriceCheckMessage || null,
          String(input.imageUrl || "").trim() || defaultImageUrl(itemType, itemNo),
          String(input.notes || "").trim(),
          retail.retailPriceCad,
          boolToDb(retail.isRetired),
          retail.retiredYear || null,
          retail.legoUrl || null,
          stamp,
          stamp,
        ]
      );
      return getWishlist(Number(inserted.id));
    } catch (error) {
      if (isUniqueError(error)) {
        const dup = new Error("That item is already on the Wishlist.");
        dup.status = 409;
        throw dup;
      }
      throw error;
    }
  }

  async function updateWishlist(id, input) {
    const existing = await db.get("SELECT * FROM wishlist WHERE id = ?", [id]);
    if (!existing) {
      const error = new Error("Wishlist item not found.");
      error.status = 404;
      throw error;
    }
    const itemType = normalizeItemType(input.itemType ?? existing.item_type);
    const merged = {
      itemType,
      itemNo: input.itemNo ?? existing.item_no,
      name: input.name ?? existing.name,
      theme: input.theme ?? existing.theme,
      year: input.year ?? existing.year,
      pieceCount: input.pieceCount ?? existing.piece_count,
      priority: input.priority ?? existing.priority,
      targetPrice: input.targetPrice !== undefined ? input.targetPrice : existing.target_price,
      notes: input.notes ?? existing.notes,
      imageUrl: input.imageUrl ?? existing.image_url,
    };
    const { errors, itemNo } = validateWishlist(merged);
    if (errors.length) {
      const error = new Error(errors.join(" "));
      error.status = 400;
      throw error;
    }
    const retail = retailInput(input, existing);

    let priceNew = existing.price_new;
    let priceUsedComplete = existing.price_used_complete;
    let priceUsedIncomplete = existing.price_used_incomplete;
    let srcNew = existing.price_new_source;
    let srcComplete = existing.price_used_complete_source;
    let srcIncomplete = existing.price_used_incomplete_source;
    let atNew = existing.price_new_checked_at;
    let atComplete = existing.price_used_complete_checked_at;
    let atIncomplete = existing.price_used_incomplete_checked_at;
    const stamp = nowIso();

    const applyManual = (condition, currentPrice, currentSource, currentAt) => {
      const next = priceValueFor(input, condition);
      if (next === undefined) return [currentPrice, currentSource, currentAt];
      if (next == null) return [null, null, null];
      return [next, "manual", stamp];
    };

    const newCondition = itemType === "minifig" ? "new" : "new_sealed";
    [priceNew, srcNew, atNew] = applyManual(newCondition, priceNew, srcNew, atNew);
    [priceUsedComplete, srcComplete, atComplete] = applyManual(
      "used_complete",
      priceUsedComplete,
      srcComplete,
      atComplete
    );
    [priceUsedIncomplete, srcIncomplete, atIncomplete] = applyManual(
      "used_incomplete",
      priceUsedIncomplete,
      srcIncomplete,
      atIncomplete
    );

    try {
      await db.run(
        `UPDATE wishlist SET
          item_type = ?, item_no = ?, name = ?, theme = ?, year = ?, piece_count = ?,
          priority = ?, target_price = ?,
          price_new = ?, price_used_complete = ?, price_used_incomplete = ?,
          price_new_source = ?, price_used_complete_source = ?, price_used_incomplete_source = ?,
          price_new_checked_at = ?, price_used_complete_checked_at = ?, price_used_incomplete_checked_at = ?,
          image_url = ?, notes = ?, retail_price_cad = ?, is_retired = ?, retired_year = ?,
          lego_url = ?, updated_at = ?
        WHERE id = ?`,
        [
          itemType,
          itemNo,
          String(merged.name).trim(),
          String(merged.theme || "").trim(),
          toInt(merged.year),
          toInt(merged.pieceCount),
          merged.priority || "medium",
          toNumber(merged.targetPrice),
          priceNew,
          priceUsedComplete,
          priceUsedIncomplete,
          srcNew,
          srcComplete,
          srcIncomplete,
          atNew,
          atComplete,
          atIncomplete,
          String(merged.imageUrl || "").trim() || defaultImageUrl(itemType, itemNo),
          String(merged.notes || "").trim(),
          retail.retailPriceCad,
          boolToDb(retail.isRetired),
          retail.retiredYear || null,
          retail.legoUrl || null,
          stamp,
          id,
        ]
      );
    } catch (error) {
      if (isUniqueError(error)) {
        const dup = new Error("That item is already on the Wishlist.");
        dup.status = 409;
        throw dup;
      }
      throw error;
    }
    return getWishlist(id);
  }

  async function applyLivePrices(id, lookup) {
    const existing = await db.get("SELECT * FROM wishlist WHERE id = ?", [id]);
    if (!existing) {
      const error = new Error("Wishlist item not found.");
      error.status = 404;
      throw error;
    }
    const stamp = lookup.checkedAt || nowIso();
    if (!lookup.ok || !lookup.prices) {
      await db.run(
        `UPDATE wishlist SET
          last_price_check_at = ?, last_price_check_status = ?, last_price_check_message = ?, updated_at = ?
        WHERE id = ?`,
        [stamp, lookup.status || "error", lookup.message || "Lookup failed.", stamp, id]
      );
      return getWishlist(id);
    }

    const itemType = existing.item_type;
    const newPrice = itemType === "minifig" ? lookup.prices.new : lookup.prices.new_sealed;
    const catalog = lookup.catalog || {};
    await db.run(
      `UPDATE wishlist SET
        name = CASE WHEN name IS NULL OR name = '' THEN COALESCE(NULLIF(?, ''), name) ELSE name END,
        theme = CASE WHEN theme IS NULL OR theme = '' THEN COALESCE(NULLIF(?, ''), theme) ELSE theme END,
        year = COALESCE(year, ?),
        piece_count = COALESCE(piece_count, ?),
        image_url = CASE WHEN image_url IS NULL OR image_url = '' THEN COALESCE(NULLIF(?, ''), image_url) ELSE image_url END,
        price_new = ?, price_used_complete = ?, price_used_incomplete = ?,
        price_new_source = ?, price_used_complete_source = ?, price_used_incomplete_source = ?,
        price_new_checked_at = ?, price_used_complete_checked_at = ?, price_used_incomplete_checked_at = ?,
        last_price_check_at = ?, last_price_check_status = ?, last_price_check_message = ?,
        updated_at = ?
      WHERE id = ?`,
      [
        catalog.name || "",
        catalog.theme || "",
        catalog.year ?? null,
        catalog.pieceCount ?? null,
        catalog.imageUrl || "",
        newPrice,
        lookup.prices.used_complete,
        lookup.prices.used_incomplete,
        newPrice != null ? "live" : null,
        lookup.prices.used_complete != null ? "live" : null,
        lookup.prices.used_incomplete != null ? "live" : null,
        stamp,
        stamp,
        stamp,
        stamp,
        lookup.status || "ok",
        lookup.message || "Live BrickLink Canadian seller prices updated.",
        stamp,
        id,
      ]
    );
    return getWishlist(id);
  }

  async function deleteWishlist(id) {
    const result = await db.run("DELETE FROM wishlist WHERE id = ?", [id]);
    if (!result.changes) {
      const error = new Error("Wishlist item not found.");
      error.status = 404;
      throw error;
    }
    return { ok: true };
  }

  async function moveWishlistToOwned(id, ownedInput = {}) {
    const wish = await getWishlist(id);
    if (!wish) {
      const error = new Error("Wishlist item not found.");
      error.status = 404;
      throw error;
    }
    const defaultCondition =
      ownedInput.condition ||
      wish.cheapestCondition ||
      (wish.itemType === "minifig" ? "new" : "new_sealed");
    const created = await insertOwned({
      itemType: wish.itemType,
      itemNo: wish.itemNo,
      name: wish.name,
      theme: wish.theme,
      year: wish.year,
      pieceCount: wish.pieceCount,
      condition: defaultCondition,
      hasBox: ownedInput.hasBox ?? (wish.itemType === "set" ? defaultCondition === "new_sealed" : null),
      hasInstructions:
        ownedInput.hasInstructions ?? (wish.itemType === "set" ? defaultCondition === "new_sealed" : null),
      pricePaid: ownedInput.pricePaid ?? wish.cheapestPrice,
      purchaseDate: ownedInput.purchaseDate || new Date().toISOString().slice(0, 10),
      imageUrl: wish.imageUrl,
      notes: ownedInput.notes ?? wish.notes,
      retailPriceCad: wish.retailPriceCad,
      isRetired: wish.isRetired,
      retiredYear: wish.retiredYear,
      legoUrl: wish.legoUrl,
    });
    await deleteWishlist(id);
    return created;
  }

  async function summary() {
    const owned = await listOwned();
    const wishlist = await listWishlist();
    const ownedSets = owned.filter((item) => item.itemType === "set");
    const ownedFigs = owned.filter((item) => item.itemType === "minifig");
    const wishSets = wishlist.filter((item) => item.itemType === "set");
    const wishFigs = wishlist.filter((item) => item.itemType === "minifig");
    const pieces = owned.reduce((sum, item) => sum + (Number(item.pieceCount) || 0), 0);
    const spent = owned.reduce((sum, item) => sum + (Number(item.pricePaid) || 0), 0);
    const priced = wishlist.filter((item) => item.cheapestPrice != null);
    priced.sort((a, b) => a.cheapestPrice - b.cheapestPrice);
    const cheapest = priced[0] || null;
    const estimated = priced.reduce((sum, item) => sum + item.cheapestPrice, 0);
    return {
      ownedCount: owned.length,
      ownedSets: ownedSets.length,
      ownedMinifigs: ownedFigs.length,
      totalPiecesOwned: pieces,
      totalSpentCad: roundMoney(spent),
      wishlistCount: wishlist.length,
      wishlistSets: wishSets.length,
      wishlistMinifigs: wishFigs.length,
      cheapestWishlist: cheapest
        ? {
            id: cheapest.id,
            itemType: cheapest.itemType,
            itemNo: cheapest.itemNo,
            name: cheapest.name,
            price: cheapest.cheapestPrice,
            condition: cheapest.cheapestCondition,
          }
        : null,
      estimatedWishlistTotalCad: roundMoney(estimated),
      wishlistPricedCount: priced.length,
      underTargetCount: wishlist.filter((item) => item.atOrBelowTarget).length,
      belowRetailCount: wishlist.filter((item) => item.cheapestVsRetail?.belowRetail).length,
    };
  }

  async function exportData() {
    return {
      exportedAt: nowIso(),
      currency: "CAD",
      owner: "Jack Grant-Walls",
      location: "Toronto, Canada",
      owned: await listOwned(),
      wishlist: await listWishlist(),
    };
  }

  async function importData(payload, { mode = "merge" } = {}) {
    const owned = Array.isArray(payload?.owned) ? payload.owned : [];
    const wishlist = Array.isArray(payload?.wishlist) ? payload.wishlist : [];
    if (mode === "replace") {
      await db.exec("DELETE FROM owned");
      await db.exec("DELETE FROM wishlist");
    }
    const result = { ownedAdded: 0, ownedUpdated: 0, wishlistAdded: 0, wishlistUpdated: 0, errors: [] };

    for (const item of owned) {
      try {
        const type = normalizeItemType(item.itemType);
        const no = normalizeItemNo(type, item.itemNo);
        const existing = await db.get("SELECT id FROM owned WHERE item_type = ? AND item_no = ?", [type, no]);
        if (existing) {
          await updateOwned(existing.id, item);
          result.ownedUpdated += 1;
        } else {
          await insertOwned(item);
          result.ownedAdded += 1;
        }
      } catch (error) {
        result.errors.push(`Owned ${item.itemNo || "?"}: ${error.message}`);
      }
    }

    for (const item of wishlist) {
      try {
        const type = normalizeItemType(item.itemType);
        const no = normalizeItemNo(type, item.itemNo);
        const existing = await db.get("SELECT id FROM wishlist WHERE item_type = ? AND item_no = ?", [type, no]);
        const normalized = {
          ...item,
          prices: item.prices || {
            new: item.priceNew,
            new_sealed: item.priceNewSealed ?? item.priceNew,
            used_complete: item.priceUsedComplete,
            used_incomplete: item.priceUsedIncomplete,
          },
        };
        if (existing) {
          await updateWishlist(existing.id, normalized);
          result.wishlistUpdated += 1;
        } else {
          await insertWishlist(normalized);
          result.wishlistAdded += 1;
        }
      } catch (error) {
        result.errors.push(`Wishlist ${item.itemNo || "?"}: ${error.message}`);
      }
    }
    return result;
  }

  async function applyVerified21306Facts() {
    const row = await db.get("SELECT * FROM wishlist WHERE item_type = 'set' AND item_no = '21306-1'");
    if (!row) return;
    await db.run(
      `UPDATE wishlist SET
        retail_price_cad = COALESCE(retail_price_cad, 69.99),
        is_retired = COALESCE(is_retired, 1),
        retired_year = COALESCE(NULLIF(retired_year, ''), 'Dec 2017'),
        lego_url = COALESCE(NULLIF(lego_url, ''), 'https://www.lego.com/en-ca/product/yellow-submarine-21306'),
        piece_count = COALESCE(piece_count, 553)
      WHERE id = ?`,
      [row.id]
    );
  }

  async function seedIfEmpty() {
    const seeded = await db.get("SELECT value FROM meta WHERE key = 'seeded'");
    if (!seeded) {
      const wishCount = Number((await db.get("SELECT COUNT(*) AS n FROM wishlist")).n);
      const ownedCount = Number((await db.get("SELECT COUNT(*) AS n FROM owned")).n);
      if (wishCount === 0 && ownedCount === 0) {
        await insertWishlist({
          itemType: "set",
          itemNo: "21306",
          name: "Yellow Submarine",
          theme: "Ideas",
          year: 2016,
          pieceCount: 553,
          priority: "high",
          targetPrice: null,
          prices: {
            new_sealed: 299,
            used_complete: 245,
            used_incomplete: 205,
          },
          priceSource: "baseline",
          priceCheckedAt: "2026-12-07T17:00:00.000Z",
          lastPriceCheckAt: "2026-12-07T17:00:00.000Z",
          lastPriceCheckStatus: "baseline",
          lastPriceCheckMessage: "Manually recorded Canadian BrickLink baseline from Dec 7, 2026.",
          imageUrl: defaultImageUrl("set", "21306-1"),
          notes: "Manually recorded baseline from Dec 7, 2026: Used Incomplete CA$205, Used Complete CA$245, New Sealed CA$299.",
          retailPriceCad: 69.99,
          isRetired: true,
          retiredYear: "Dec 2017",
          legoUrl: "https://www.lego.com/en-ca/product/yellow-submarine-21306",
        });
      }
      if (db.dialect === "postgres") {
        await db.run(
          "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          ["seeded", nowIso()]
        );
      } else {
        await db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", ["seeded", nowIso()]);
      }
    }
    await applyVerified21306Facts();
    return true;
  }

  return {
    dialect: db.dialect,
    listOwned,
    listWishlist,
    getOwned,
    getWishlist,
    insertOwned,
    updateOwned,
    deleteOwned,
    insertWishlist,
    updateWishlist,
    applyLivePrices,
    deleteWishlist,
    moveWishlistToOwned,
    summary,
    exportData,
    importData,
    seedIfEmpty,
  };
}

export { openDatabase };
