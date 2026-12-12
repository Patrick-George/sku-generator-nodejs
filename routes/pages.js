const express = require("express");
const fs = require("fs");
const path = require("path");
const storage = require("../lib/storage");
const sku = require("../lib/sku");
const books = require("../lib/books");
const quotes = require("../lib/quotes");
const orders = require("../lib/orders");
const salesOrders = require("../lib/sales-orders");
const erp = require("../lib/erp");
const tally = require("../lib/tally");
const compare = require("../lib/compare");
const { historyWorkbook } = require("../lib/excel");

const router = express.Router();

function noticeFromQuery(query) {
  if (query.saved === "1" && query.reused) {
    return { type: "warn", text: `This configuration already has short code ${query.reused}. Reusing it — no new code was created.` };
  }
  if (query.saved === "1") {
    if (query.code) return { type: "ok", text: `Saved ${query.code}` };
    if (query.sku) return { type: "ok", text: `Saved ${query.sku}` };
    return { type: "ok", text: "Saved to history." };
  }
  return null;
}

router.get("/", (req, res) => {
  const data = storage.load();
  const model = sku.resolveForm(data.inventory, req.query);
  if (model && model.useShortCodes) model.existingShortCode = sku.lookupShortCode(model.signature, data.short_codes);
  res.render("home", { title: "SKU Generator", page: "home", model, notice: noticeFromQuery(req.query) });
});

router.post("/save", (req, res) => {
  const data = storage.load();
  const model = sku.resolveForm(data.inventory, req.body);
  if (!model || !model.sku) return res.redirect("/");
  const existing = model.useShortCodes ? sku.lookupShortCode(model.signature, data.short_codes) : null;
  const machine = model.sel[model.mfName] || {};
  const result = sku.addToSkuHistory(storage, {
    sku: model.sku,
    description: model.mappedDesc || model.allBreakdown.map((item) => item.name).join(" - "),
    category: model.category,
    config: model.sel,
    extras: model.chosen,
    machineCode: model.selectedMachineCode,
    machineName: machine.name || null,
    mappedName: model.mappedName,
    mappedDesc: model.mappedDesc,
    breakdownItems: model.allBreakdown,
    signature: model.useShortCodes ? model.signature : null,
    prefix: model.useShortCodes ? model.prefix : null,
  });
  const params = new URLSearchParams();
  params.set("category", model.category);
  if (model.selectedMachineCode) params.set("machine", model.selectedMachineCode);
  for (const widget of model.widgets) {
    if (widget.kind === "text" || widget.kind === "textarea") params.set(`txt_${widget.name}`, widget.value || "");
    else if (widget.kind !== "machine") params.set(`opt_${widget.name}`, widget.value || "");
  }
  for (const extra of model.chosen) params.append("extra", extra.code);
  if (model.extrasMode === "Single") params.set("extra_single", model.singleExtra || "None");
  params.set("saved", "1");
  if (existing) params.set("reused", existing);
  else if (result && result.shortCode) params.set("code", result.shortCode);
  else params.set("sku", model.sku);
  res.redirect(`/?${params.toString()}`);
});

router.get("/history", (req, res) => {
  const data = storage.load();
  const history = data.sku_history || [];
  const filterKey = req.query.filter || "all";
  const groupBy = req.query.group || "recent";
  const query = req.query.q || "";
  const filtered = sku.filterSkuHistory(history, data.inventory, query, filterKey);
  const cbmCount = history.filter((entry) => sku.isCustomBlastMachine(entry, data.inventory)).length;
  const sections = sku.groupHistoryForDisplay(filtered, data.inventory, groupBy).map(([title, entries]) => [
    title,
    entries.map((entry) => {
      const full = sku.enrichHistoryEntry(entry, data.inventory);
      full.label = sku.historyRowLabel(entry, data.inventory);
      return full;
    }),
  ]);
  res.render("history", {
    title: "SKU History",
    page: "history",
    history,
    filtered,
    sections,
    filters: sku.historyFilterOptions(history),
    filterKey,
    groupBy,
    query,
    cbmCount,
  });
});

router.get("/history/export.xlsx", async (req, res, next) => {
  try {
    const data = storage.load();
    const filtered = sku.filterSkuHistory(data.sku_history || [], data.inventory, req.query.q || "", req.query.filter || "all");
    const buffer = await historyWorkbook(filtered, data.short_codes);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename=blastline_sku_history.xlsx");
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

router.post("/history/clear", (req, res) => {
  storage.saveHistory([]);
  req.session.flash = { type: "ok", text: "History cleared. Short codes were kept." };
  res.redirect("/history");
});

router.get("/decoder", (req, res) => {
  const q = (req.query.q || "").trim();
  const data = storage.load();
  const shortRec = q ? sku.findRegistryByCode(data.short_codes, q) : null;
  let best = null;
  let others = [];
  let itemName = "";
  let itemDesc = "";
  let matchedCode = null;
  if (q && !shortRec) {
    const results = sku.decodeSku(q, data.inventory);
    best = results[0] || null;
    others = results.slice(1);
    if (best && data.inventory[best.category]) {
      const built = sku.buildSelectionFromDecode(best, data.inventory[best.category]);
      [itemName, itemDesc] = sku.generateMappedNameAndDescription(
        built.sel,
        built.fieldOrder,
        built.chosen,
        built.fittingsSelected,
        data.inventory[best.category].fields
      );
      matchedCode = sku.findCodeForSku(data.short_codes, q);
    }
  }
  res.render("decoder", { title: "SKU Decoder", page: "decoder", q, shortRec, best, others, itemName, itemDesc, matchedCode });
});

function booksQuery(req) {
  return {
    q: req.query.q || "",
    status: req.query.status || "all",
    page: req.query.page || 1,
  };
}

function booksInfo() {
  const info = books.meta() || {};
  const taken = info.taken_at || "";
  const [year, month, day] = taken.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const takenAt = year && month && day ? `${Number(day)} ${months[Number(month) - 1]} ${year}` : taken;
  return {
    organization: info.organization || "Blastline India Private Limited",
    takenAt: takenAt || "17 Nov 2026",
  };
}

function booksTabs() {
  const itemCounts = books.counts();
  const quoteSummary = quotes.summary();
  const orderSummary = orders.summary();
  const salesSummary = salesOrders.summary();
  return {
    items: itemCounts ? itemCounts.total : null,
    quotes: quoteSummary ? quoteSummary.docs : null,
    sales: salesSummary ? salesSummary.docs : null,
    orders: orderSummary ? orderSummary.docs : null,
  };
}

function renderDocumentList(req, res, store, options) {
  const result = store.search(booksQuery(req));
  const { page: current, ...rest } = result;
  const span = store.summary();
  const counts = store.counts();
  res.render("books-list", {
    title: "Zoho Books History",
    page: "books",
    section: options.section,
    tabs: booksTabs(),
    intro: options.intro(span),
    base: options.base,
    prefix: options.prefix,
    placeholder: options.placeholder,
    nameLabel: "Number",
    columns: options.columns,
    empty: options.empty,
    emptySuggest: options.emptySuggest,
    statuses: counts ? counts.statuses : [],
    totalDocs: counts ? counts.total : 0,
    ready: result.ready,
    ...rest,
    current,
  });
}

const QUOTE_LIST = {
  section: "quotes",
  base: "/books-quotes",
  prefix: "quotes",
  placeholder: "Search quote number, customer, item, SKU, part number, or type",
  empty: "No quotes match this search.",
  emptySuggest: "No matching quotes",
  columns: [
    { key: "date", label: "Date" },
    { key: "party", label: "Customer" },
    { key: "type", label: "Type" },
    { key: "person", label: "Sales person" },
    { key: "status", label: "Status" },
    { key: "total", label: "Total", num: true },
    { key: "lines", label: "Lines", num: true },
  ],
  intro(span) {
    if (!span) return "Past Zoho Books quotes.";
    return `Past Zoho Books quotes. ${span.docs.toLocaleString("en-IN")} quotes from ${span.from} to ${span.to}.`;
  },
};

const SALES_LIST = {
  section: "sales",
  base: "/books-sales",
  prefix: "sales",
  placeholder: "Search order number, customer, item, SKU, part number, or type",
  empty: "No sales orders match this search.",
  emptySuggest: "No matching sales orders",
  columns: [
    { key: "date", label: "Date" },
    { key: "party", label: "Customer" },
    { key: "type", label: "Type" },
    { key: "person", label: "Sales person" },
    { key: "status", label: "Status" },
    { key: "total", label: "Total", num: true },
    { key: "lines", label: "Lines", num: true },
  ],
  intro(span) {
    if (!span) return "Past Zoho Books sales orders.";
    return `Past Zoho Books sales orders. ${span.docs.toLocaleString("en-IN")} orders from ${span.from} to ${span.to}.`;
  },
};

const ORDER_LIST = {
  section: "orders",
  base: "/books-orders",
  prefix: "orders",
  placeholder: "Search PO number, vendor, item, SKU, or part number",
  empty: "No purchase orders match this search.",
  emptySuggest: "No matching purchase orders",
  columns: [
    { key: "date", label: "Date" },
    { key: "party", label: "Vendor" },
    { key: "type", label: "Type" },
    { key: "status", label: "Status" },
    { key: "total", label: "Total", num: true },
    { key: "lines", label: "Lines", num: true },
  ],
  intro(span) {
    if (!span) return "Past Zoho Books purchase orders.";
    return `Past Zoho Books purchase orders. ${span.docs.toLocaleString("en-IN")} orders from ${span.from} to ${span.to}.`;
  },
};

router.get("/books-items/suggest", (req, res) => {
  const status = req.query.status || "all";
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  const rows = books.suggest(q, status).map((row) => ({
    item_id: row.item_id,
    name: row.name,
    sku: row.sku,
    part_number: row.part_number,
    rate: books.formatValue("rate", row.rate),
    status: row.status,
  }));
  res.json({ rows });
});

router.get("/books-items/search", (req, res) => {
  const result = books.search(booksQuery(req));
  res.json({
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      rate_label: books.formatValue("rate", row.rate),
    })),
  });
});

router.get("/books-items/:id", (req, res) => {
  const item = books.getItem(req.params.id);
  if (!item) return res.status(404).send("Item not found.");
  res.render("book-item", {
    title: item.name,
    page: "books",
    section: "items",
    tabs: booksTabs(),
    item,
    summary: books.summaryOf(item),
    customFields: books.customFieldsOf(item.raw),
    locations: books.locationsOf(item.raw),
    extra: books.extraFields(item.raw),
    raw: JSON.stringify(item.raw, null, 2),
  });
});

router.get("/books-items", (req, res) => {
  const result = books.search(booksQuery(req));
  const { page: current, ...rest } = result;
  res.render("books", {
    title: "Zoho Books History",
    ready: result.ready,
    info: booksInfo(),
    counts: books.counts() || { total: 0, active: 0, inactive: 0 },
    money: (value) => books.formatValue("rate", value),
    section: "items",
    tabs: booksTabs(),
    ...rest,
    current,
    page: "books",
  });
});

router.get("/books-quotes/suggest", (req, res) => {
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  res.json({ rows: quotes.suggest(q, req.query.status || "all") });
});

router.get("/books-quotes/search", (req, res) => {
  res.json(quotes.search(booksQuery(req)));
});

router.get("/books-quotes/:id", (req, res) => {
  if (!quotes.isReady()) return res.status(503).send(quotes.error() || "Quotes backup is not loaded.");
  const doc = quotes.present(req.params.id);
  if (!doc) return res.status(404).send("Quote not found.");
  res.render("book-doc", {
    title: doc.number,
    page: "books",
    section: "quotes",
    tabs: booksTabs(),
    listHref: "/books-quotes",
    listLabel: "Quotes",
    doc,
  });
});

router.get("/books-quotes", (req, res) => {
  renderDocumentList(req, res, quotes, QUOTE_LIST);
});

router.get("/books-orders/suggest", (req, res) => {
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  res.json({ rows: orders.suggest(q, req.query.status || "all") });
});

router.get("/books-orders/search", (req, res) => {
  res.json(orders.search(booksQuery(req)));
});

router.get("/books-orders/:id", (req, res) => {
  if (!orders.isReady()) return res.status(503).send(orders.error() || "Purchase orders backup is not loaded.");
  const doc = orders.present(req.params.id);
  if (!doc) return res.status(404).send("Purchase order not found.");
  res.render("book-doc", {
    title: doc.number,
    page: "books",
    section: "orders",
    tabs: booksTabs(),
    listHref: "/books-orders",
    listLabel: "Purchase orders",
    doc,
  });
});

router.get("/books-orders", (req, res) => {
  renderDocumentList(req, res, orders, ORDER_LIST);
});

router.get("/books-sales/suggest", (req, res) => {
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  res.json({ rows: salesOrders.suggest(q, req.query.status || "all") });
});

router.get("/books-sales/search", (req, res) => {
  res.json(salesOrders.search(booksQuery(req)));
});

router.get("/books-sales/:id", (req, res) => {
  if (!salesOrders.isReady()) return res.status(503).send(salesOrders.error() || "Sales orders backup is not loaded.");
  const doc = salesOrders.present(req.params.id);
  if (!doc) return res.status(404).send("Sales order not found.");
  res.render("book-doc", {
    title: doc.number,
    page: "books",
    section: "sales",
    tabs: booksTabs(),
    listHref: "/books-sales",
    listLabel: "Sales orders",
    doc,
  });
});

router.get("/books-sales", (req, res) => {
  renderDocumentList(req, res, salesOrders, SALES_LIST);
});

function catalogTakenAt(info, fallback) {
  const taken = info.taken_at || "";
  const [year, month, day] = taken.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return year && month && day ? `${Number(day)} ${months[Number(month) - 1]} ${year}` : (taken || fallback);
}

function erpInfo() {
  const info = erp.meta() || {};
  return {
    organization: info.organization || "Blastline India Private Limited",
    takenAt: catalogTakenAt(info, "18 Nov 2026"),
  };
}

router.get("/erp-items/suggest", (req, res) => {
  const status = req.query.status || "all";
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  const rows = erp.suggest(q, status).map((row) => ({
    item_id: row.item_id,
    name: row.name,
    sku: row.sku,
    part_number: row.part_number,
    rate: erp.formatValue("rate", row.rate),
    status: row.status,
  }));
  res.json({ rows });
});

router.get("/erp-items/search", (req, res) => {
  const result = erp.search(booksQuery(req));
  res.json({
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      rate_label: erp.formatValue("rate", row.rate),
    })),
  });
});

router.get("/erp-items/:id", (req, res) => {
  const item = erp.getItem(req.params.id);
  if (!item) return res.status(404).send("Item not found.");
  const schema = erp.fieldSchema();
  res.render("erp-item", {
    title: item.name,
    page: "erp",
    item,
    summary: erp.summaryOf(item, { keepEmpty: true }),
    customFields: erp.customFieldsOf(item.raw, { keepEmpty: true, known: schema.custom }),
    locations: erp.locationsOf(item.raw),
    extra: erp.extraFields(item.raw, { keepEmpty: true, known: schema.extra }),
    raw: JSON.stringify(item.raw, null, 2),
  });
});

router.get("/erp-items", (req, res) => {
  const result = erp.search(booksQuery(req));
  const { page: current, ...rest } = result;
  res.render("erp", {
    title: "ERP Items",
    ready: result.ready,
    info: erpInfo(),
    counts: erp.counts() || { total: 0, active: 0, inactive: 0 },
    money: (value) => erp.formatValue("rate", value),
    ...rest,
    current,
    page: "erp",
  });
});

function tallyInfo() {
  const info = tally.meta() || {};
  return {
    organization: info.organization || "Blastline India Pvt Ltd",
    takenAt: catalogTakenAt(info, "24 Nov 2026"),
  };
}

const TALLY_SUMMARY_KEYS = [
  "sku", "part_number", "coo", "group_name", "status", "unit", "rate", "purchase_rate",
  "stock_on_hand", "hsn_or_sac", "tax_name", "tax_percentage", "product_type", "gst_supply",
  "item_type", "last_modified_time",
];
const TALLY_EXTRA_KEYS = ["supplier", "alt_code", "old_code", "opening_rate", "opening_value", "entered_by"];

function tallyLabels(summary) {
  const labels = { purchase_rate: "Cost price", product_type: "Category", group_name: "Stock group", stock_on_hand: "Opening qty" };
  return summary.map((field) => ({ ...field, label: labels[field.key] || field.label }));
}

router.get("/tally-items/suggest", (req, res) => {
  const status = req.query.status || "all";
  const q = req.query.q || "";
  if (!String(q).trim()) return res.json({ rows: [] });
  const rows = tally.suggest(q, status).map((row) => ({
    item_id: row.item_id,
    name: row.name,
    sku: row.sku,
    part_number: row.part_number,
    rate: tally.formatValue("rate", row.rate),
    status: row.status,
  }));
  res.json({ rows });
});

router.get("/tally-items/search", (req, res) => {
  const result = tally.search(booksQuery(req));
  res.json({
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      rate_label: tally.formatValue("rate", row.rate),
    })),
  });
});

router.get("/tally-items/:id", (req, res) => {
  const item = tally.getItem(req.params.id);
  if (!item) return res.status(404).send("Item not found.");
  item.coo = item.raw.coo || "";
  item.gst_supply = item.raw.gst_supply || "";
  res.render("tally-item", {
    title: item.name,
    page: "tally",
    item,
    summary: tallyLabels(tally.summaryOf(item, { keepEmpty: true, keys: TALLY_SUMMARY_KEYS })),
    extra: tally.extraFields(item.raw, { keepEmpty: true, known: TALLY_EXTRA_KEYS, closed: true }),
    raw: JSON.stringify(item.raw, null, 2),
  });
});

router.get("/tally-items", (req, res) => {
  const result = tally.search(booksQuery(req));
  const { page: current, ...rest } = result;
  res.render("tally", {
    title: "Tally Items",
    ready: result.ready,
    info: tallyInfo(),
    counts: tally.counts() || { total: 0, active: 0, inactive: 0 },
    money: (value) => tally.formatValue("rate", value),
    ...rest,
    current,
    page: "tally",
  });
});

function compareHref(current, patch) {
  const next = { ...current, ...patch };
  const params = new URLSearchParams();
  if (next.kind && next.kind !== "problems") params.set("kind", next.kind);
  if (next.field && next.field !== "all") params.set("field", next.field);
  if (next.q) params.set("q", next.q);
  if (next.page && Number(next.page) > 1) params.set("page", String(next.page));
  const query = params.toString();
  return query ? `/compare?${query}` : "/compare";
}

router.get("/compare", (req, res) => {
  const erpRows = erp.all();
  const tallyRows = tally.all();
  const ready = erpRows.ready && tallyRows.ready;
  const current = {
    kind: req.query.kind || "problems",
    field: req.query.field || "all",
    q: req.query.q || "",
    page: req.query.page || 1,
  };
  const result = ready ? compare.report(erpRows.rows, tallyRows.rows, current) : null;
  const view = result || { counts: {}, fields: compare.FIELDS, kind: "problems", field: "all", q: current.q, rows: [], total: 0, page: 1, pages: 1 };
  res.render("compare", {
    title: "Compare",
    ready,
    loadError: [erpRows.loadError, tallyRows.loadError].filter(Boolean).join(" "),
    ...view,
    current: view.page,
    page: "compare",
    href: (patch) => compareHref({ kind: view.kind, field: view.field, q: view.q }, patch),
  });
});

router.get("/category-items", (req, res) => {
  const file = path.join(__dirname, "..", "category_items.json");
  let rows = [];
  if (fs.existsSync(file)) rows = JSON.parse(fs.readFileSync(file, "utf8"));
  const q = (req.query.q || "").trim().toLowerCase();
  if (q) rows = rows.filter((row) => `${row.category} ${row.group}`.toLowerCase().includes(q));
  const groups = [];
  const index = new Map();
  for (const row of rows) {
    if (!index.has(row.category)) {
      index.set(row.category, []);
      groups.push([row.category, index.get(row.category)]);
    }
    index.get(row.category).push(row.group);
  }
  res.render("categories", { title: "Category - Item Pairs", page: "categories", q: req.query.q || "", groups });
});

module.exports = router;
