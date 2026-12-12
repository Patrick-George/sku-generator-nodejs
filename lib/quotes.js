const path = require("path");
const { createDocuments, fieldsOf, firstFilled, formatMoney, formatQty, formatTax } = require("./documents");

const docs = createDocuments({
  dbFile: process.env.QUOTES_DB || path.join(__dirname, "..", "data", "Quotes.sqlite"),
  table: "quotes",
  idColumn: "quote_id",
  numberColumn: "quote_number",
  dateColumn: "quote_date",
  statusColumn: "quote_status",
  partyColumn: "customer_name",
  totalColumn: "total",
  currencyColumn: "currency_code",
  extras: [{ column: "sales_person", key: "person" }],
  computed: [{
    key: "type",
    sql: `CASE WHEN MAX("gst_treatment") = 'overseas' THEN 'Export' ELSE 'Domestic' END`,
  }],
  searchAliases: [
    { terms: ["export", "exports"], sql: `"gst_treatment" = 'overseas'` },
    { terms: ["domestic"], sql: `"gst_treatment" IS NULL OR "gst_treatment" <> 'overseas'` },
  ],
  searchColumns: [
    "quote_number", "customer_name", "customer_number", "subject", "sales_person",
    "item_name", "item_desc", "sku", "item_cf_part", "project_name", "purchaseorder", "notes",
    "gst_treatment",
  ],
  statusOrder: ["draft", "sent", "accepted", "approved", "invoiced", "expired", "rejected"],
  missingMessage: "Quotes backup file was not deployed.",
  openMessage: "Could not open the quotes backup.",
});

const HEADER = [
  { key: "quote_date", label: "Quote date", kind: "date" },
  { key: "expiry_date", label: "Expiry", kind: "date" },
  { key: "quote_status", label: "Status", kind: "status" },
  { key: "customer_name", label: "Customer" },
  { key: "customer_number", label: "Customer #" },
  { key: "sales_person", label: "Sales person" },
  { key: "location_name", label: "Location" },
  { key: "subject", label: "Subject" },
  { key: "purchaseorder", label: "Customer PO" },
  { key: "project_name", label: "Project" },
  { key: "currency_code", label: "Currency" },
  { key: "exchange_rate", label: "Exchange rate", hideOne: true },
  { key: "subtotal", label: "Subtotal", kind: "money" },
  { key: "entity_discount_amount", label: "Discount", kind: "money", hideZero: true },
  { key: "adjustment", label: "Adjustment", kind: "money", hideZero: true },
  { key: "total", label: "Total", kind: "money" },
  { key: "place_of_supply_with_state_code", label: "Place of supply" },
  { key: "gst_treatment", label: "GST treatment", kind: "status" },
  { key: "gst_identification_number_gstin", label: "GSTIN" },
  { key: "billing_address", label: "Billing address" },
  { key: "billing_city", label: "Billing city" },
  { key: "billing_state", label: "Billing state" },
  { key: "billing_country", label: "Billing country" },
  { key: "shipping_address", label: "Shipping address" },
  { key: "shipping_city", label: "Shipping city" },
  { key: "shipping_state", label: "Shipping state" },
  { key: "shipping_country", label: "Shipping country" },
  { key: "cf_sales_rep_and_ph", label: "Sales rep and phone" },
  { key: "cf_enquiry_date", label: "Enquiry date", kind: "date" },
  { key: "cf_revision", label: "Revision", kind: "number", hideZero: true },
  { key: "cf_currency", label: "Custom currency" },
];

function lineOf(row) {
  const currency = row.currency_code || "INR";
  return {
    name: row.item_name || "Item",
    desc: row.item_desc || "",
    sku: row.sku || "—",
    part: row.item_cf_part || "—",
    qty: formatQty(row.quantity),
    unit: row.usage_unit || "—",
    price: formatMoney(row.item_price, currency),
    tax: formatTax(row),
    total: formatMoney(row.item_total, currency),
  };
}

function present(id) {
  const rows = docs.rowsFor(id);
  if (!rows) return null;
  const first = rows[0];
  return {
    number: first.quote_number || "Quote",
    party: first.customer_name || "",
    lines: rows.map(lineOf),
    summary: [
      { label: "Type", value: first.gst_treatment === "overseas" ? "Export" : "Domestic" },
      ...fieldsOf(first, HEADER),
    ],
    blocks: [
      { label: "Notes", text: firstFilled(rows, "notes") },
      { label: "Terms", text: firstFilled(rows, "terms_and_conditions") },
    ].filter((block) => block.text),
  };
}

module.exports = { ...docs, present };
