const fs = require("fs");
const path = require("path");
const initSqlJs = require("sql.js");

const PAGE_SIZE = 40;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ACRONYMS = new Set(["GST", "GSTIN", "PO", "HSN", "SAC", "IGST", "CGST", "SGST", "INR", "USD", "EUR", "GBP"]);

function ident(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Unsafe SQL name: ${name}`);
  return `"${name}"`;
}

function formatDate(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return text;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return text;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

function labelStatus(value) {
  return String(value || "")
    .trim()
    .replace(/_/g, " ")
    .replace(/\b\w+/g, (word) => {
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });
}

function formatMoney(amount, currency) {
  if (amount == null || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  const code = currency || "INR";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${code} ${n.toFixed(2)}`;
  }
}

function formatQty(value) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return String(n);
}

function formatTax(row) {
  if (row.item_tax) return String(row.item_tax);
  if (row.item_tax_pct != null && row.item_tax_pct !== "" && Number(row.item_tax_pct) !== 0) return `${row.item_tax_pct}%`;
  return "—";
}

function filledText(value) {
  if (value == null) return "";
  const text = String(value).trim();
  return text;
}

function firstFilled(rows, key) {
  for (const row of rows) {
    const text = filledText(row[key]);
    if (text) return text;
  }
  return "";
}

function fieldsOf(row, specs) {
  const currency = row.currency_code || "INR";
  const out = [];
  for (const spec of specs) {
    const value = row[spec.key];
    if (value == null || (typeof value === "string" && value.trim() === "")) continue;
    if (spec.hideZero && Number(value) === 0) continue;
    if (spec.hideOne && Number(value) === 1) continue;
    let shown = "";
    if (spec.kind === "date") shown = formatDate(value);
    else if (spec.kind === "money") shown = formatMoney(value, currency);
    else if (spec.kind === "status") shown = labelStatus(value);
    else if (spec.kind === "number") shown = String(Number(value));
    else shown = String(value).trim();
    if (!shown || shown === "—") continue;
    out.push({ label: spec.label, value: shown });
  }
  return out;
}

function createDocuments({
  dbFile,
  table,
  idColumn,
  numberColumn,
  dateColumn,
  statusColumn,
  partyColumn,
  totalColumn,
  currencyColumn,
  searchColumns,
  extras = [],
  computed = [],
  searchAliases = [],
  statusOrder = [],
  missingMessage,
  openMessage,
}) {
  const tableSql = ident(table);
  const idSql = ident(idColumn);
  const selectList = [
    `${idSql} AS item_id`,
    `MAX(${ident(numberColumn)}) AS name`,
    `MAX(${ident(dateColumn)}) AS doc_date`,
    `MAX(${ident(statusColumn)}) AS status`,
    `MAX(${ident(partyColumn)}) AS party`,
    `MAX(${ident(currencyColumn)}) AS currency`,
    `MAX(${ident(totalColumn)}) AS total_amount`,
    ...extras.map((extra) => `MAX(${ident(extra.column)}) AS ${ident(extra.key)}`),
    ...computed.map((item) => `${item.sql} AS ${ident(item.key)}`),
    "COUNT(*) AS line_count",
  ].join(", ");
  for (const column of searchColumns) ident(column);

  let db = null;
  let openError = null;
  let loading = null;

  function fileInfo() {
    try {
      if (!fs.existsSync(dbFile)) return `missing ${dbFile}`;
      return `${dbFile} (${fs.statSync(dbFile).size} bytes)`;
    } catch (err) {
      return `${dbFile} (${err.message})`;
    }
  }

  function prepare() {
    if (!loading) loading = load();
    return loading;
  }

  async function load() {
    if (!fs.existsSync(dbFile)) {
      openError = `${missingMessage} ${fileInfo()}`;
      return;
    }
    try {
      const wasmPath = path.join(path.dirname(require.resolve("sql.js")), "sql-wasm.wasm");
      const SQL = await initSqlJs({ locateFile: () => wasmPath });
      db = new SQL.Database(fs.readFileSync(dbFile));
      openError = null;
    } catch (err) {
      db = null;
      openError = `${openMessage} ${err.message}. ${fileInfo()}`;
    }
  }

  function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  function queryGet(sql, params = []) {
    return queryAll(sql, params)[0];
  }

  function likePattern(query) {
    const escaped = String(query || "").toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
    return `%${escaped}%`;
  }

  function whereClause(query, status) {
    const clauses = [];
    const params = [];
    const q = String(query || "").trim();
    if (q) {
      const contains = likePattern(q);
      const parts = [`(${searchColumns.map((column) => `lower(${ident(column)}) LIKE ? ESCAPE '\\'`).join(" OR ")})`];
      params.push(...searchColumns.map(() => contains));
      const alias = searchAliases.find((item) => item.terms.includes(q.toLowerCase()));
      if (alias) parts.push(`(${alias.sql})`);
      clauses.push(`(${parts.join(" OR ")})`);
    }
    if (status && status !== "all") {
      clauses.push(`${ident(statusColumn)} = ?`);
      params.push(status);
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params, q };
  }

  function formatListRow(row) {
    const date = formatDate(row.doc_date);
    const total = formatMoney(row.total_amount, row.currency);
    const party = filledText(row.party);
    const formatted = {
      item_id: row.item_id,
      name: filledText(row.name) || "—",
      date: date || "—",
      party: party || "—",
      status: labelStatus(row.status) || "—",
      total,
      lines: String(row.line_count),
      sku: party,
      part_number: date,
      rate: total,
    };
    for (const extra of extras) {
      const value = filledText(row[extra.key]);
      formatted[extra.key] = value || "—";
    }
    for (const item of computed) {
      const value = filledText(row[item.key]);
      formatted[item.key] = value || "—";
    }
    return formatted;
  }

  function failedSearch(query, safeStatus, pageSize, err) {
    return {
      ready: false,
      loadError: err ? `${err.message}. ${fileInfo()}` : openError,
      rows: [],
      total: 0,
      page: 1,
      pages: 1,
      pageSize,
      q: query,
      status: safeStatus,
    };
  }

  function search({ q = "", status = "all", page = 1, pageSize = PAGE_SIZE } = {}) {
    const query = String(q || "").trim();
    const safeStatus = status && status !== "all" ? String(status) : "all";
    const size = Math.min(Math.max(Number(pageSize) || PAGE_SIZE, 1), 100);
    if (!db) return failedSearch(query, safeStatus, size);
    try {
      const filter = whereClause(query, safeStatus);
      const total = queryGet(
        `SELECT COUNT(DISTINCT ${idSql}) AS n FROM ${tableSql} ${filter.sql}`,
        filter.params
      ).n;
      const pages = Math.max(1, Math.ceil(total / size));
      const current = Math.min(Math.max(Number(page) || 1, 1), pages);
      const rows = queryAll(
        `SELECT ${selectList} FROM ${tableSql}
         WHERE ${idSql} IN (SELECT ${idSql} FROM ${tableSql} ${filter.sql})
         GROUP BY ${idSql}
         ORDER BY doc_date DESC, name DESC
         LIMIT ? OFFSET ?`,
        [...filter.params, size, (current - 1) * size]
      ).map(formatListRow);
      return { ready: true, loadError: null, rows, total, page: current, pages, pageSize: size, q: query, status: safeStatus };
    } catch (err) {
      return failedSearch(query, safeStatus, size, err);
    }
  }

  function suggest(q, status = "all", limit = 12) {
    return search({ q, status, page: 1, pageSize: Math.min(limit, 20) }).rows;
  }

  function counts() {
    if (!db) return null;
    try {
      const rows = queryAll(
        `SELECT ${ident(statusColumn)} AS status, COUNT(DISTINCT ${idSql}) AS n FROM ${tableSql} GROUP BY ${ident(statusColumn)}`
      );
      const byStatus = new Map(rows.map((row) => [row.status, row.n]));
      const statuses = [];
      for (const value of statusOrder) {
        if (!byStatus.has(value)) continue;
        statuses.push({ value, label: labelStatus(value), count: byStatus.get(value) });
        byStatus.delete(value);
      }
      for (const [value, count] of byStatus) {
        statuses.push({ value: value || "", label: labelStatus(value) || "Blank", count });
      }
      const total = rows.reduce((sum, row) => sum + row.n, 0);
      return { total, statuses };
    } catch {
      return null;
    }
  }

  function summary() {
    if (!db) return null;
    try {
      const row = queryGet(
        `SELECT COUNT(DISTINCT ${idSql}) AS docs, MIN(${ident(dateColumn)}) AS first_date, MAX(${ident(dateColumn)}) AS last_date FROM ${tableSql}`
      );
      return { docs: row.docs, from: formatDate(row.first_date), to: formatDate(row.last_date) };
    } catch {
      return null;
    }
  }

  function rowsFor(id) {
    if (!db) return null;
    const rows = queryAll(`SELECT * FROM ${tableSql} WHERE ${idSql} = ? ORDER BY row_id`, [String(id)]);
    return rows.length ? rows : null;
  }

  return {
    DB_FILE: dbFile,
    PAGE_SIZE,
    prepare,
    search,
    suggest,
    counts,
    summary,
    rowsFor,
    error: () => openError,
    isReady: () => Boolean(db),
  };
}

module.exports = {
  PAGE_SIZE,
  createDocuments,
  formatDate,
  formatMoney,
  formatQty,
  formatTax,
  labelStatus,
  firstFilled,
  fieldsOf,
};
