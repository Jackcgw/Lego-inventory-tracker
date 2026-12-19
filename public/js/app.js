const state = {
  view: "owned",
  owned: [],
  wishlist: [],
  summary: null,
  search: "",
  itemType: "all",
  theme: "",
  condition: "",
  priority: "",
  underTarget: false,
  belowRetail: false,
  retiredOnly: false,
  sort: "recent",
  editing: null,
  moving: null,
  lookupLive: false,
  lookupCheckedAt: null,
};

const els = {
  summary: document.getElementById("summary"),
  list: document.getElementById("list"),
  search: document.getElementById("search"),
  sort: document.getElementById("sort"),
  filters: document.getElementById("filters"),
  banner: document.getElementById("statusBanner"),
  itemModal: document.getElementById("itemModal"),
  itemForm: document.getElementById("itemForm"),
  modalTitle: document.getElementById("modalTitle"),
  modalBody: document.getElementById("modalBody"),
  moveModal: document.getElementById("moveModal"),
  moveBody: document.getElementById("moveBody"),
  ioModal: document.getElementById("ioModal"),
  ioTitle: document.getElementById("ioTitle"),
  ioBody: document.getElementById("ioBody"),
  btnRefreshAll: document.getElementById("btnRefreshAll"),
};

function cad(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  return `CA$${Number(value).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function when(iso) {
  if (!iso) return "never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });
}

function conditionLabel(itemType, condition) {
  if (itemType === "minifig") {
    return { new: "New", used_complete: "Used (Complete)", used_incomplete: "Used (Incomplete)" }[condition] || condition;
  }
  return { new_sealed: "New Sealed", used_complete: "Used Complete", used_incomplete: "Used Incomplete" }[condition] || condition;
}

function sourceLabel(source) {
  if (source === "live") return "Live-checked";
  if (source === "baseline") return "Baseline";
  if (source === "manual") return "Manual";
  return "Not set";
}

function signedCad(delta) {
  const abs = cad(Math.abs(delta)).replace("CA$", "CA$");
  return `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${abs}`;
}

function comparisonText(cmp, { retired = false } = {}) {
  if (!cmp) return "";
  if (cmp.atRetail) return "At LEGO retail";
  if (cmp.belowRetail) {
    return `${signedCad(cmp.delta)} / ${cmp.percent}% vs ${retired ? "original retail" : "LEGO retail"}`;
  }
  return `${retired ? "Aftermarket markup" : "Above retail"} ${signedCad(cmp.delta)} / +${cmp.percent}%`;
}

function retailBox(item, comparisons) {
  if (item.retailPriceCad == null) {
    return `<div class="retail-box"><div class="label">${item.isRetired ? "Original LEGO Retail (CA$)" : "LEGO Retail (CA$)"}</div><div class="retail-metrics">Not set — add a verified LEGO.com/ca price to compare.</div></div>`;
  }
  const rows = comparisons
    .filter((row) => row.cmp)
    .map((row) => {
      const cls = row.cmp.belowRetail ? "delta-good" : row.cmp.aboveRetail ? "delta-bad" : "";
      return `<div><strong>${row.label}:</strong> <span class="${cls}">${comparisonText(row.cmp, { retired: item.isRetired })}</span></div>`;
    })
    .join("");
  const tone = comparisons.some((row) => row.cmp?.belowRetail)
    ? "below"
    : comparisons.some((row) => row.cmp?.aboveRetail)
      ? "above"
      : "";
  return `<div class="retail-box ${tone}">
    <div class="label">${item.retailLabel || (item.isRetired ? "Original LEGO Retail (CA$)" : "LEGO Retail (CA$)")}</div>
    <div class="retail-metrics">
      <div>${cad(item.retailPriceCad)}${item.isRetired && item.retiredYear ? ` · retired ${escapeHtml(item.retiredYear)}` : ""}</div>
      ${rows || "<div>Add a BrickLink or paid price to compare.</div>"}
    </div>
  </div>`;
}

function showBanner(message, kind = "") {
  if (!message) {
    els.banner.hidden = true;
    els.banner.textContent = "";
    return;
  }
  els.banner.hidden = false;
  els.banner.className = `status-banner ${kind}`.trim();
  els.banner.textContent = message;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body && !(options.body instanceof FormData) && typeof options.body !== "string"
      ? { "Content-Type": "application/json", ...(options.headers || {}) }
      : options.headers,
    ...options,
    body:
      options.body && typeof options.body !== "string" && !(options.body instanceof FormData)
        ? JSON.stringify(options.body)
        : options.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `Request failed (${res.status})`);
  return data;
}

async function loadState() {
  const data = await api("/api/state");
  state.owned = data.owned;
  state.wishlist = data.wishlist;
  state.summary = data.summary;
  render();
}

function currentItems() {
  return state.view === "owned" ? state.owned : state.wishlist;
}

function themes() {
  return [...new Set(currentItems().map((item) => item.theme).filter(Boolean))].sort();
}

function filteredItems() {
  const q = state.search.trim().toLowerCase();
  let items = currentItems().filter((item) => {
    if (state.itemType !== "all" && item.itemType !== state.itemType) return false;
    if (state.theme && item.theme !== state.theme) return false;
    if (state.view === "owned" && state.condition && item.condition !== state.condition) return false;
    if (state.view === "wishlist" && state.priority && item.priority !== state.priority) return false;
    if (state.view === "wishlist" && state.underTarget && !item.atOrBelowTarget) return false;
    if (state.belowRetail) {
      const cmp = state.view === "wishlist" ? item.cheapestVsRetail : item.paidVsRetail;
      if (!cmp?.belowRetail) return false;
    }
    if (state.retiredOnly && !item.isRetired) return false;
    if (!q) return true;
    return [item.itemNo, item.name, item.theme].some((value) => String(value || "").toLowerCase().includes(q));
  });

  const priorityRank = { high: 0, medium: 1, low: 2 };
  items = [...items].sort((a, b) => {
    if (state.sort === "cheap") {
      const ap = state.view === "wishlist" ? a.cheapestPrice : a.pricePaid;
      const bp = state.view === "wishlist" ? b.cheapestPrice : b.pricePaid;
      return (ap ?? Infinity) - (bp ?? Infinity);
    }
    if (state.sort === "savings") return (b.savingsVsTarget ?? -Infinity) - (a.savingsVsTarget ?? -Infinity);
    if (state.sort === "retail") {
      const aPct = state.view === "wishlist" ? a.cheapestVsRetail?.percent : a.paidVsRetail?.percent;
      const bPct = state.view === "wishlist" ? b.cheapestVsRetail?.percent : b.paidVsRetail?.percent;
      return (aPct ?? Infinity) - (bPct ?? Infinity);
    }
    if (state.sort === "priority") return (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9);
    if (state.sort === "pieces") return (b.pieceCount ?? -1) - (a.pieceCount ?? -1);
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
  return items;
}

function renderSummary() {
  const s = state.summary || {};
  const cheapest = s.cheapestWishlist;
  els.summary.innerHTML = `
    <article class="stat"><div class="label">Owned</div><div class="value">${s.ownedSets ?? 0} sets · ${s.ownedMinifigs ?? 0} figs</div><div class="hint">${s.ownedCount ?? 0} items total</div></article>
    <article class="stat"><div class="label">Pieces owned</div><div class="value">${(s.totalPiecesOwned ?? 0).toLocaleString("en-CA")}</div><div class="hint">Sets and minifigs with a count</div></article>
    <article class="stat"><div class="label">Total spent</div><div class="value">${cad(s.totalSpentCad ?? 0)}</div><div class="hint">Purchase prices in CAD</div></article>
    <article class="stat"><div class="label">Wishlist</div><div class="value">${s.wishlistSets ?? 0} sets · ${s.wishlistMinifigs ?? 0} figs</div><div class="hint">${s.underTargetCount ?? 0} at or below target</div></article>
    <article class="stat accent"><div class="label">Cheapest wishlist now</div><div class="value">${cheapest ? cad(cheapest.price) : "—"}</div><div class="hint">${cheapest ? `${cheapest.itemNo} ${cheapest.name}` : "No priced items yet"}</div></article>
    <article class="stat"><div class="label">Wishlist total</div><div class="value">${cad(s.estimatedWishlistTotalCad ?? 0)}</div><div class="hint">At lowest known prices</div></article>
  `;
}

function renderFilters() {
  const themeOptions = [`<option value="">All themes</option>`]
    .concat(themes().map((theme) => `<option value="${theme}" ${state.theme === theme ? "selected" : ""}>${theme}</option>`))
    .join("");
  if (state.view === "owned") {
    const conditions = state.itemType === "minifig"
      ? [["new", "New"], ["used_complete", "Used (Complete)"], ["used_incomplete", "Used (Incomplete)"]]
      : state.itemType === "set"
        ? [["new_sealed", "New Sealed"], ["used_complete", "Used Complete"], ["used_incomplete", "Used Incomplete"]]
        : [["new_sealed", "New Sealed"], ["new", "New"], ["used_complete", "Used Complete"], ["used_incomplete", "Used Incomplete"]];
    els.filters.innerHTML = `
      <label>Theme <select id="filterTheme">${themeOptions}</select></label>
      <label>Condition <select id="filterCondition"><option value="">All conditions</option>${conditions
        .map(([value, label]) => `<option value="${value}" ${state.condition === value ? "selected" : ""}>${label}</option>`)
        .join("")}</select></label>
      <label><input id="filterBelowRetail" type="checkbox" ${state.belowRetail ? "checked" : ""}/> Below retail</label>
      <label><input id="filterRetired" type="checkbox" ${state.retiredOnly ? "checked" : ""}/> Retired</label>
    `;
    els.sort.innerHTML = `
      <option value="recent">Recently Added</option>
      <option value="cheap">Cheapest Price first</option>
      <option value="retail">Best Deal vs Retail</option>
      <option value="pieces">Piece Count</option>
    `;
  } else {
    els.filters.innerHTML = `
      <label>Theme <select id="filterTheme">${themeOptions}</select></label>
      <label>Priority <select id="filterPriority">
        <option value="">All priorities</option>
        <option value="high" ${state.priority === "high" ? "selected" : ""}>High</option>
        <option value="medium" ${state.priority === "medium" ? "selected" : ""}>Medium</option>
        <option value="low" ${state.priority === "low" ? "selected" : ""}>Low</option>
      </select></label>
      <label><input id="filterUnder" type="checkbox" ${state.underTarget ? "checked" : ""}/> Under target</label>
      <label><input id="filterBelowRetail" type="checkbox" ${state.belowRetail ? "checked" : ""}/> Below retail</label>
      <label><input id="filterRetired" type="checkbox" ${state.retiredOnly ? "checked" : ""}/> Retired</label>
    `;
    els.sort.innerHTML = `
      <option value="cheap">Cheapest Price first</option>
      <option value="savings">Biggest Savings vs Target</option>
      <option value="retail">Best Deal vs Retail</option>
      <option value="priority">Priority</option>
      <option value="pieces">Piece Count</option>
      <option value="recent">Recently Added</option>
    `;
  }
  els.sort.value = state.sort;
  document.getElementById("filterTheme")?.addEventListener("change", (event) => {
    state.theme = event.target.value;
    renderList();
  });
  document.getElementById("filterCondition")?.addEventListener("change", (event) => {
    state.condition = event.target.value;
    renderList();
  });
  document.getElementById("filterPriority")?.addEventListener("change", (event) => {
    state.priority = event.target.value;
    renderList();
  });
  document.getElementById("filterUnder")?.addEventListener("change", (event) => {
    state.underTarget = event.target.checked;
    renderList();
  });
  document.getElementById("filterBelowRetail")?.addEventListener("change", (event) => {
    state.belowRetail = event.target.checked;
    renderList();
  });
  document.getElementById("filterRetired")?.addEventListener("change", (event) => {
    state.retiredOnly = event.target.checked;
    renderList();
  });
}

function linksHtml(item) {
  return `
    <div class="link-row">
      <a href="${item.links.canadaSellers}" target="_blank" rel="noopener">CA sellers</a>
      <a href="${item.links.priceGuide}" target="_blank" rel="noopener">Price guide</a>
      <a href="${item.links.catalog}" target="_blank" rel="noopener">Catalog</a>
      <a href="${item.legoLinks?.primary || item.legoUrl || "#"}" target="_blank" rel="noopener">LEGO.com/ca</a>
    </div>
  `;
}

function ownedCard(item) {
  return `
    <article class="card" data-id="${item.id}">
      <div class="thumb"><img src="${item.imageUrl}" alt="" onerror="this.style.display='none'" /></div>
      <div class="card-body">
        <div class="card-top">
          <div>
            <div class="kicker">
              <span class="badge ${item.itemType}">${item.itemType === "minifig" ? "Minifigure" : "Set"}</span>
              <span class="badge">${item.itemNo}</span>
              <span class="badge">${conditionLabel(item.itemType, item.condition)}</span>
              ${item.isRetired ? `<span class="badge retired">Retired${item.retiredYear ? ` · ${escapeHtml(item.retiredYear)}` : ""}</span>` : ""}
            </div>
            <h3>${item.name}</h3>
            <p class="meta">${[item.theme, item.year, item.pieceCount ? `${item.pieceCount} pcs` : null].filter(Boolean).join(" · ")}</p>
          </div>
          <strong>${cad(item.pricePaid)}</strong>
        </div>
        <p class="meta">
          ${item.itemType === "set" ? `${item.hasBox ? "Has box" : "No box"} · ${item.hasInstructions ? "Has instructions" : "No instructions"} · ` : ""}
          ${item.purchaseDate ? `Bought ${item.purchaseDate}` : "Purchase date not set"}
        </p>
        ${retailBox(item, [{ label: "Paid vs retail", cmp: item.paidVsRetail }])}
        ${linksHtml(item)}
        ${item.notes ? `<p class="notes">${escapeHtml(item.notes)}</p>` : ""}
        <div class="card-actions">
          <button class="btn ghost" data-edit="${item.id}" type="button">Edit</button>
          <button class="btn danger" data-delete="${item.id}" type="button">Delete</button>
        </div>
      </div>
    </article>
  `;
}

function wishlistCard(item) {
  const conditions = item.itemType === "minifig" ? ["new", "used_complete", "used_incomplete"] : ["new_sealed", "used_complete", "used_incomplete"];
  return `
    <article class="card ${item.atOrBelowTarget || item.cheapestVsRetail?.belowRetail ? "deal" : ""}" data-id="${item.id}">
      <div class="thumb"><img src="${item.imageUrl}" alt="" onerror="this.style.display='none'" /></div>
      <div class="card-body">
        <div class="card-top">
          <div>
            <div class="kicker">
              <span class="badge ${item.itemType}">${item.itemType === "minifig" ? "Minifigure" : "Set"}</span>
              <span class="badge">${item.itemNo}</span>
              <span class="badge ${item.priority}">${item.priority}</span>
              ${item.isRetired ? `<span class="badge retired">Retired${item.retiredYear ? ` · ${escapeHtml(item.retiredYear)}` : ""}</span>` : ""}
              ${item.atOrBelowTarget ? `<span class="badge deal">At or below target</span>` : ""}
              ${item.cheapestVsRetail?.belowRetail ? `<span class="badge deal">Below retail</span>` : ""}
              ${item.cheapestVsRetail?.aboveRetail ? `<span class="badge markup">Above retail</span>` : ""}
            </div>
            <h3>${item.name}</h3>
            <p class="meta">${[item.theme, item.year, item.pieceCount ? `${item.pieceCount} pcs` : null].filter(Boolean).join(" · ")}</p>
          </div>
          <div>
            <strong>${cad(item.cheapestPrice)}</strong>
            <div class="meta">Target ${cad(item.targetPrice)}</div>
          </div>
        </div>
        <div class="price-grid">
          ${conditions
            .map((condition) => {
              const meta = item.priceMeta[condition] || {};
              return `<div class="price-chip ${item.cheapestCondition === condition ? "best" : ""}">
                <div class="cond">${conditionLabel(item.itemType, condition)}</div>
                <div class="amt">${cad(item.prices[condition])}</div>
                <div class="src">${sourceLabel(meta.source)}${meta.checkedAt ? ` · ${when(meta.checkedAt)}` : ""}</div>
              </div>`;
            })
            .join("")}
        </div>
        ${retailBox(
          item,
          conditions.map((condition) => ({
            label: `${conditionLabel(item.itemType, condition)} vs retail`,
            cmp: item.retailComparisons?.[condition],
          }))
        )}
        <p class="meta">Last check: ${when(item.lastPriceCheckAt)} · ${item.lastPriceCheckMessage || "No live check yet"}</p>
        ${linksHtml(item)}
        ${item.notes ? `<p class="notes">${escapeHtml(item.notes)}</p>` : ""}
        <div class="card-actions">
          <button class="btn secondary" data-refresh="${item.id}" type="button">Refresh CA prices</button>
          <button class="btn primary" data-move="${item.id}" type="button">Move to Owned</button>
          <button class="btn ghost" data-edit="${item.id}" type="button">Edit</button>
          <button class="btn danger" data-delete="${item.id}" type="button">Delete</button>
        </div>
      </div>
    </article>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderList() {
  const items = filteredItems();
  if (!currentItems().length) {
    if (state.view === "owned") {
      els.list.innerHTML = `
        <div class="empty">
          <h2>No owned sets or minifigures yet</h2>
          <p>Add the LEGO you already have. Wishlist stays separate until you buy something.</p>
          <button class="btn primary" id="emptyAdd" type="button">Add Set</button>
          <button class="btn ghost" id="emptyAddFig" type="button">Add Minifigure</button>
        </div>`;
      document.getElementById("emptyAdd")?.addEventListener("click", () => openEditor({ itemType: "set" }));
      document.getElementById("emptyAddFig")?.addEventListener("click", () => openEditor({ itemType: "minifig" }));
    } else {
      els.list.innerHTML = `
        <div class="empty">
          <h2>Wishlist is empty</h2>
          <p>Add a set or minifigure you want, then refresh Canadian BrickLink prices.</p>
          <button class="btn primary" id="emptyWish" type="button">Add to Wishlist</button>
        </div>`;
      document.getElementById("emptyWish")?.addEventListener("click", () => openEditor({ itemType: "set" }));
    }
    return;
  }
  if (!items.length) {
    els.list.innerHTML = `<div class="empty"><h2>No matches</h2><p>Try a different search or filter.</p></div>`;
    return;
  }
  els.list.innerHTML = items.map((item) => (state.view === "owned" ? ownedCard(item) : wishlistCard(item))).join("");
}

function render() {
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === state.view));
  document.querySelectorAll("#typePills .pill").forEach((pill) => pill.classList.toggle("active", pill.dataset.type === state.itemType));
  els.btnRefreshAll.hidden = state.view !== "wishlist";
  renderSummary();
  renderFilters();
  renderList();
}

function field(name, label, value = "", type = "text", extra = "") {
  return `<div class="field ${extra}"><label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${value ?? ""}" /></div>`;
}

function openEditor(item = {}, { isNew = !item.id } = {}) {
  state.editing = { ...item, isNew, view: state.view };
  state.lookupLive = false;
  state.lookupCheckedAt = null;
  const itemType = item.itemType || "set";
  const isWish = state.view === "wishlist";
  els.modalTitle.textContent = isNew ? (isWish ? "Add to Wishlist" : "Add to Owned") : "Edit item";
  const conditions = itemType === "minifig"
    ? [["new", "New"], ["used_complete", "Used (Complete)"], ["used_incomplete", "Used (Incomplete)"]]
    : [["new_sealed", "New Sealed"], ["used_complete", "Used Complete"], ["used_incomplete", "Used Incomplete"]];

  els.modalBody.innerHTML = `
    <div class="form-grid">
      <div class="field">
        <label for="itemType">Item type</label>
        <select id="itemType" name="itemType">
          <option value="set" ${itemType === "set" ? "selected" : ""}>Set</option>
          <option value="minifig" ${itemType === "minifig" ? "selected" : ""}>Minifigure</option>
        </select>
      </div>
      ${field("itemNo", itemType === "minifig" ? "Minifigure ID" : "Set number", item.itemNo || "", "text")}
      ${field("name", "Name", item.name || "", "text", "full")}
      ${field("theme", "Theme", item.theme || "")}
      ${field("year", "Year", item.year || "", "number")}
      ${field("pieceCount", itemType === "minifig" ? "Piece count (optional)" : "Piece count", item.pieceCount || "", "number")}
      ${field("retailPriceCad", item.isRetired ? "Original LEGO Retail (CA$)" : "LEGO Retail Price (CAD)", item.retailPriceCad ?? "", "number")}
      ${field("retiredYear", "Retired (e.g. Dec 2017)", item.retiredYear || "")}
      ${field("legoUrl", "LEGO.com/ca product URL (optional)", item.legoUrl || "", "url", "full")}
      <div class="field full toggles">
        <label><input id="isRetired" type="checkbox" ${item.isRetired ? "checked" : ""}/> Retired set / minifigure</label>
      </div>
      ${
        isWish
          ? `<div class="field"><label for="priority">Priority</label><select id="priority">
              <option value="high" ${item.priority === "high" ? "selected" : ""}>High</option>
              <option value="medium" ${!item.priority || item.priority === "medium" ? "selected" : ""}>Medium</option>
              <option value="low" ${item.priority === "low" ? "selected" : ""}>Low</option>
            </select></div>
            ${field("targetPrice", "Target price (CAD)", item.targetPrice ?? "", "number")}`
          : `<div class="field"><label for="condition">Condition</label><select id="condition">${conditions
              .map(([value, label]) => `<option value="${value}" ${item.condition === value ? "selected" : ""}>${label}</option>`)
              .join("")}</select></div>
            ${field("pricePaid", "Price paid (CAD)", item.pricePaid ?? "", "number")}
            ${field("purchaseDate", "Purchase date", item.purchaseDate || "", "date")}`
      }
      ${
        isWish
          ? `${field("priceNew", itemType === "minifig" ? "CA price · New" : "CA price · New Sealed", item.prices?.[itemType === "minifig" ? "new" : "new_sealed"] ?? "", "number")}
             ${field("priceUsedComplete", "CA price · Used Complete", item.prices?.used_complete ?? "", "number")}
             ${field("priceUsedIncomplete", "CA price · Used Incomplete", item.prices?.used_incomplete ?? "", "number")}`
          : itemType === "set"
            ? `<div class="field full toggles">
                <label><input id="hasBox" type="checkbox" ${item.hasBox ? "checked" : ""}/> Has box</label>
                <label><input id="hasInstructions" type="checkbox" ${item.hasInstructions ? "checked" : ""}/> Has instructions</label>
              </div>`
            : `<div class="field full toggles">
                <label><input id="hasBox" type="checkbox" ${item.hasBox ? "checked" : ""}/> Has packaging (optional)</label>
                <label><input id="hasInstructions" type="checkbox" ${item.hasInstructions ? "checked" : ""}/> Has instructions (optional)</label>
              </div>`
      }
      ${field("imageUrl", "Image URL (optional)", item.imageUrl || "", "url", "full")}
      <div class="field full"><label for="notes">Notes</label><textarea id="notes" rows="3">${escapeHtml(item.notes || "")}</textarea></div>
      <p class="help full">${itemType === "minifig" ? "Minifigure IDs stay as entered, for example idea025 or sw0001a. Do not add -1." : "Set numbers without a suffix get -1 automatically, so 21306 becomes 21306-1."} Retail prices are never guessed — enter a verified LEGO.com/ca CAD price, or try Fetch LEGO retail.</p>
      <p class="lookup-status full" id="lookupStatus"></p>
    </div>
  `;
  document.getElementById("itemType").addEventListener("change", () => {
    const nextType = document.getElementById("itemType").value;
    openEditor({ ...readEditor(), itemType: nextType, id: item.id }, { isNew });
  });
  els.itemModal.showModal();
  document.getElementById("itemNo").focus();
}

function readEditor() {
  const itemType = document.getElementById("itemType").value;
  const payload = {
    itemType,
    itemNo: document.getElementById("itemNo").value,
    name: document.getElementById("name").value,
    theme: document.getElementById("theme").value,
    year: document.getElementById("year").value,
    pieceCount: document.getElementById("pieceCount").value,
    imageUrl: document.getElementById("imageUrl").value,
    notes: document.getElementById("notes").value,
    retailPriceCad: document.getElementById("retailPriceCad").value,
    isRetired: document.getElementById("isRetired").checked,
    retiredYear: document.getElementById("retiredYear").value,
    legoUrl: document.getElementById("legoUrl").value,
  };
  if (state.view === "wishlist") {
    payload.priority = document.getElementById("priority").value;
    payload.targetPrice = document.getElementById("targetPrice").value;
    payload.prices = {
      new: document.getElementById("priceNew").value,
      new_sealed: document.getElementById("priceNew").value,
      used_complete: document.getElementById("priceUsedComplete").value,
      used_incomplete: document.getElementById("priceUsedIncomplete").value,
    };
    if (state.lookupLive) {
      payload.priceSource = "live";
      payload.priceCheckedAt = state.lookupCheckedAt;
      payload.lastPriceCheckAt = state.lookupCheckedAt;
      payload.lastPriceCheckStatus = "ok";
      payload.lastPriceCheckMessage = "Live BrickLink Canadian seller prices updated.";
    }
  } else {
    payload.condition = document.getElementById("condition").value;
    payload.pricePaid = document.getElementById("pricePaid").value;
    payload.purchaseDate = document.getElementById("purchaseDate").value;
    payload.hasBox = document.getElementById("hasBox")?.checked || false;
    payload.hasInstructions = document.getElementById("hasInstructions")?.checked || false;
  }
  return payload;
}

async function saveEditor() {
  const payload = readEditor();
  const isWish = state.view === "wishlist";
  const id = state.editing?.id;
  try {
    if (id) {
      await api(isWish ? `/api/wishlist/${id}` : `/api/owned/${id}`, { method: "PUT", body: payload });
    } else {
      await api(isWish ? "/api/wishlist" : "/api/owned", { method: "POST", body: payload });
    }
    els.itemModal.close();
    await loadState();
    showBanner("Saved.", "ok");
  } catch (error) {
    document.getElementById("lookupStatus").textContent = error.message;
  }
}

async function lookupCurrent() {
  const status = document.getElementById("lookupStatus");
  status.textContent = "Looking up BrickLink…";
  try {
    const result = await api("/api/bricklink/lookup", {
      method: "POST",
      body: {
        itemType: document.getElementById("itemType").value,
        itemNo: document.getElementById("itemNo").value,
        includePrices: state.view === "wishlist",
      },
    });
    if (result.catalog) {
      document.getElementById("itemNo").value = result.catalog.itemNo;
      if (!document.getElementById("name").value) document.getElementById("name").value = result.catalog.name || "";
      if (!document.getElementById("theme").value) document.getElementById("theme").value = result.catalog.theme || "";
      if (!document.getElementById("year").value && result.catalog.year) document.getElementById("year").value = result.catalog.year;
      if (!document.getElementById("pieceCount").value && result.catalog.pieceCount) {
        document.getElementById("pieceCount").value = result.catalog.pieceCount;
      }
      if (!document.getElementById("imageUrl").value && result.catalog.imageUrl) {
        document.getElementById("imageUrl").value = result.catalog.imageUrl;
      }
    }
    if (state.view === "wishlist" && result.prices) {
      const type = document.getElementById("itemType").value;
      const newPrice = type === "minifig" ? result.prices.new : result.prices.new_sealed;
      if (newPrice != null) document.getElementById("priceNew").value = newPrice;
      if (result.prices.used_complete != null) document.getElementById("priceUsedComplete").value = result.prices.used_complete;
      if (result.prices.used_incomplete != null) document.getElementById("priceUsedIncomplete").value = result.prices.used_incomplete;
      if (result.ok) {
        state.lookupLive = true;
        state.lookupCheckedAt = result.checkedAt || new Date().toISOString();
      }
    }
    status.textContent = result.message || (result.ok ? "Lookup complete." : "Lookup failed.");
  } catch (error) {
    status.textContent = error.message;
  }
}

async function lookupLegoCurrent() {
  const status = document.getElementById("lookupStatus");
  status.textContent = "Checking LEGO.com/ca…";
  try {
    const result = await api("/api/lego/lookup", {
      method: "POST",
      body: {
        itemType: document.getElementById("itemType").value,
        itemNo: document.getElementById("itemNo").value,
        legoUrl: document.getElementById("legoUrl").value,
      },
    });
    if (result.ok && result.retailPriceCad != null) {
      document.getElementById("retailPriceCad").value = result.retailPriceCad;
    }
    if (result.isRetired) document.getElementById("isRetired").checked = true;
    if (result.legoUrl && !document.getElementById("legoUrl").value) {
      document.getElementById("legoUrl").value = result.legoUrl;
    }
    status.textContent = result.message || (result.ok ? "LEGO retail lookup complete." : "LEGO retail lookup failed.");
  } catch (error) {
    status.textContent = error.message;
  }
}

function openMove(item) {
  state.moving = item;
  const conditions = item.itemType === "minifig"
    ? [["new", "New"], ["used_complete", "Used (Complete)"], ["used_incomplete", "Used (Incomplete)"]]
    : [["new_sealed", "New Sealed"], ["used_complete", "Used Complete"], ["used_incomplete", "Used Incomplete"]];
  els.moveBody.innerHTML = `
    <p>Move <strong>${escapeHtml(item.itemNo)} ${escapeHtml(item.name)}</strong> into Owned.</p>
    <div class="form-grid">
      <div class="field"><label for="moveCondition">Condition</label><select id="moveCondition">${conditions
        .map(([value, label]) => `<option value="${value}" ${item.cheapestCondition === value ? "selected" : ""}>${label}</option>`)
        .join("")}</select></div>
      ${field("movePrice", "Price paid (CAD)", item.cheapestPrice ?? "", "number")}
      ${field("moveDate", "Purchase date", new Date().toISOString().slice(0, 10), "date")}
      ${
        item.itemType === "set"
          ? `<div class="field full toggles">
              <label><input id="moveBox" type="checkbox" ${item.cheapestCondition === "new_sealed" ? "checked" : ""}/> Has box</label>
              <label><input id="moveIns" type="checkbox" ${item.cheapestCondition === "new_sealed" ? "checked" : ""}/> Has instructions</label>
            </div>`
          : ""
      }
    </div>
  `;
  els.moveModal.showModal();
}

async function confirmMove() {
  const item = state.moving;
  try {
    await api(`/api/wishlist/${item.id}/move-to-owned`, {
      method: "POST",
      body: {
        condition: document.getElementById("moveCondition").value,
        pricePaid: document.getElementById("movePrice").value,
        purchaseDate: document.getElementById("moveDate").value,
        hasBox: document.getElementById("moveBox")?.checked,
        hasInstructions: document.getElementById("moveIns")?.checked,
      },
    });
    els.moveModal.close();
    state.view = "owned";
    await loadState();
    showBanner("Moved to Owned.", "ok");
  } catch (error) {
    showBanner(error.message, "error");
  }
}

function openExport() {
  els.ioTitle.textContent = "Export backup";
  els.ioBody.innerHTML = `
    <p>Download a full JSON backup, or CSV files for Owned and Wishlist.</p>
    <div class="card-actions">
      <a class="btn primary" href="/api/export.json">JSON backup</a>
      <a class="btn ghost" href="/api/export.csv?list=owned">Owned CSV</a>
      <a class="btn ghost" href="/api/export.csv?list=wishlist">Wishlist CSV</a>
    </div>
  `;
  els.ioModal.showModal();
}

function openImport() {
  els.ioTitle.textContent = "Import backup";
  els.ioBody.innerHTML = `
    <p>Import a JSON backup or a CSV file. Merge updates matching item numbers; replace clears the current inventory first.</p>
    <div class="form-grid">
      <div class="field"><label for="importMode">Mode</label><select id="importMode"><option value="merge">Merge</option><option value="replace">Replace</option></select></div>
      <div class="field"><label for="importList">CSV list</label><select id="importList"><option value="owned">Owned</option><option value="wishlist">Wishlist</option></select></div>
      <div class="field full"><label for="importFile">File</label><input id="importFile" type="file" accept=".json,.csv,application/json,text/csv" /></div>
      <p class="lookup-status full" id="importStatus"></p>
    </div>
    <button class="btn primary" id="btnDoImport" type="button">Import file</button>
  `;
  document.getElementById("btnDoImport").addEventListener("click", doImport);
  els.ioModal.showModal();
}

async function doImport() {
  const file = document.getElementById("importFile").files[0];
  const status = document.getElementById("importStatus");
  if (!file) {
    status.textContent = "Choose a file first.";
    return;
  }
  const mode = document.getElementById("importMode").value;
  const text = await file.text();
  try {
    let result;
    if (file.name.endsWith(".json") || text.trim().startsWith("{")) {
      result = await api(`/api/import?mode=${mode}`, { method: "POST", body: JSON.parse(text) });
    } else {
      const list = document.getElementById("importList").value;
      result = await api(`/api/import?mode=${mode}&list=${list}`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: text,
      });
    }
    status.textContent = `Imported. ${JSON.stringify(result.result)}`;
    await loadState();
  } catch (error) {
    status.textContent = error.message;
  }
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.view = tab.dataset.view;
    state.condition = "";
    state.priority = "";
    state.underTarget = false;
    state.belowRetail = false;
    state.retiredOnly = false;
    state.sort = state.view === "wishlist" ? "cheap" : "recent";
    render();
  });
});

document.querySelectorAll("#typePills .pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    state.itemType = pill.dataset.type;
    render();
  });
});

els.search.addEventListener("input", () => {
  state.search = els.search.value;
  renderList();
});
els.sort.addEventListener("change", () => {
  state.sort = els.sort.value;
  renderList();
});
document.getElementById("btnAdd").addEventListener("click", () => openEditor({ itemType: state.itemType === "minifig" ? "minifig" : "set" }));
document.getElementById("btnSave").addEventListener("click", saveEditor);
document.getElementById("btnLookup").addEventListener("click", lookupCurrent);
document.getElementById("btnLegoLookup").addEventListener("click", lookupLegoCurrent);
document.getElementById("btnConfirmMove").addEventListener("click", confirmMove);
document.getElementById("btnExport").addEventListener("click", openExport);
document.getElementById("btnImport").addEventListener("click", openImport);
els.btnRefreshAll.addEventListener("click", async () => {
  els.btnRefreshAll.disabled = true;
  showBanner("Refreshing Canadian BrickLink prices…");
  try {
    const result = await api("/api/wishlist/refresh-all", { method: "POST", body: {} });
    await loadState();
    const failed = result.results.filter((row) => !row.ok);
    showBanner(
      failed.length
        ? `Refresh finished with ${failed.length} blocked or failed lookup${failed.length === 1 ? "" : "s"}. Existing prices were kept when a live check failed.`
        : "Canadian BrickLink prices refreshed.",
      failed.length ? "error" : "ok"
    );
  } catch (error) {
    showBanner(error.message, "error");
  } finally {
    els.btnRefreshAll.disabled = false;
  }
});

els.list.addEventListener("click", async (event) => {
  const editId = event.target.closest("[data-edit]")?.dataset.edit;
  const deleteId = event.target.closest("[data-delete]")?.dataset.delete;
  const refreshId = event.target.closest("[data-refresh]")?.dataset.refresh;
  const moveId = event.target.closest("[data-move]")?.dataset.move;
  if (editId) {
    const item = currentItems().find((row) => String(row.id) === String(editId));
    if (item) openEditor(item, { isNew: false });
  }
  if (deleteId && confirm("Delete this item?")) {
    await api(state.view === "owned" ? `/api/owned/${deleteId}` : `/api/wishlist/${deleteId}`, { method: "DELETE" });
    await loadState();
  }
  if (refreshId) {
    showBanner("Refreshing Canadian BrickLink prices…");
    const result = await api(`/api/wishlist/${refreshId}/refresh`, { method: "POST", body: {} });
    await loadState();
    showBanner(result.lookup?.message || "Refresh finished.", result.ok ? "ok" : "error");
  }
  if (moveId) {
    const item = state.wishlist.find((row) => String(row.id) === String(moveId));
    if (item) openMove(item);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== els.search && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    els.search.focus();
  }
  if ((event.key === "n" || event.key === "N") && !document.querySelector("dialog[open]") && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
    openEditor({ itemType: state.itemType === "minifig" ? "minifig" : "set" });
  }
});

state.sort = "recent";
loadState().catch((error) => showBanner(error.message, "error"));
