const fs = require("fs");
const path = require("path");

const SOURCE = process.argv[2] || "C:/Users/blast/Downloads/Sales_Order.csv";
const TARGET = process.argv[3] || "C:/Users/blast/Downloads/Sales_Orders.sqlite";

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value !== ""));
}

function columnName(header) {
  return header
    .replace(/&/g, " and ")
    .replace(/%/g, " pct ")
    .replace(/#/g, "")
    .replace(/[()./]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function uniqueNames(headers) {
  const used = new Map();
  return headers.map((header) => {
    const base = columnName(header) || "column";
    const count = used.get(base) || 0;
    used.set(base, count + 1);
    return count ? `${base}_${count + 1}` : base;
  });
}

function isIdColumn(name) {
  return name === "row_id" || name.endsWith("_id") || name.endsWith("_code") && name.includes("gst");
}

function looksNumeric(value) {
  return value !== "" && /^-?\d+(\.\d+)?$/.test(value);
}

function columnType(name, values) {
  if (isIdColumn(name) || /date|phone|fax|gstin|number|status|address|name|desc|notes|terms|reference|sku|unit|currency|treatment|method|source|label/.test(name)) {
    return "TEXT";
  }
  const filled = values.filter((value) => value !== "");
  if (filled.length && filled.every(looksNumeric)) return "REAL";
  return "TEXT";
}

function main() {
  const Database = require("better-sqlite3");
  const text = fs.readFileSync(SOURCE, "utf8");
  const rows = parseCsv(text);
  const headers = rows[0];
  const data = rows.slice(1).filter((row) => row.length === headers.length || row.some(Boolean));
  const names = uniqueNames(headers);
  const columns = names.map((name, index) => ({
    name,
    header: headers[index],
    type: columnType(name, data.map((row) => (row[index] || "").trim())),
  }));

  if (fs.existsSync(TARGET)) fs.rmSync(TARGET);
  const db = new Database(TARGET);
  db.exec(`
    CREATE TABLE column_map (
      column_name TEXT PRIMARY KEY,
      original_header TEXT,
      type TEXT
    );
    CREATE TABLE sales_orders (
      row_id INTEGER PRIMARY KEY,
      ${columns.map((column) => `"${column.name}" ${column.type}`).join(",\n      ")}
    );
  `);
  const insertMap = db.prepare("INSERT INTO column_map (column_name, original_header, type) VALUES (?, ?, ?)");
  const insert = db.prepare(
    `INSERT INTO sales_orders (row_id, ${columns.map((column) => `"${column.name}"`).join(", ")}) VALUES (${["?"].concat(columns.map(() => "?")).join(", ")})`
  );
  const write = db.transaction(() => {
    columns.forEach((column) => insertMap.run(column.name, column.header, column.type));
    data.forEach((row, index) => {
      const values = columns.map((column, columnIndex) => {
        const raw = (row[columnIndex] || "").trim();
        if (!raw) return null;
        if (column.type === "REAL") return Number(raw);
        return raw;
      });
      insert.run(index + 1, ...values);
    });
  });
  write();
  const summary = db.prepare(`
    SELECT COUNT(*) AS lines,
           COUNT(DISTINCT salesorder_id) AS docs,
           MIN(order_date) AS first_date,
           MAX(order_date) AS last_date
    FROM sales_orders
  `).get();
  const statuses = db.prepare(`
    SELECT status, COUNT(DISTINCT salesorder_id) AS docs
    FROM sales_orders
    GROUP BY status
    ORDER BY docs DESC
  `).all();
  const gst = db.prepare(`
    SELECT gst_treatment, COUNT(DISTINCT salesorder_id) AS docs
    FROM sales_orders
    GROUP BY gst_treatment
    ORDER BY docs DESC
  `).all();
  db.close();
  console.log(JSON.stringify({ target: TARGET, columns: columns.length, summary, statuses, gst }, null, 2));
}

main();
