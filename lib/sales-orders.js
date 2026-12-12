const path = require("path");
const { createDocuments, fieldsOf, firstFilled, formatMoney, formatQty, formatTax } = require("./documents");

const docs = createDocuments({
  dbFile: process.env.SALES_ORDERS_DB || path.join(__dirname, "..", "data", "Sales_Orders.sqlite"),
  table: "sales_orders",
  idColumn: "salesorder_id",
  numberColumn: "salesorder_number",
  dateColumn: "order_date",
  statusColumn: "status",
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
    "salesorder_number", "customer_name", "customer_number", "reference", "sales_person",
    "item_name", "item_desc", "sku", "item_cf_part", "project_name", "notes", "gst_treatment",
  ],
  statusOrder: ["draft", "pending_approval", "confirmed", "partially_invoiced", "invoiced"],
  missingMessage: "Sales orders backup file was not deployed.",
  openMessage: "Could not open the sales orders backup.",
});

const HEADER = [
  { key: "order_date", label: "Order date", kind: "date" },
  { key: "expected_shipment_date", label: "Expected shipment", kind: "date" },
  { key: "status", label: "Status", kind: "status" },
  { key: "custom_status", label: "Custom status" },
  { key: "customer_name", label: "Customer" },
  { key: "customer_number", label: "Customer #" },
  { key: "sales_person", label: "Sales person" },
  { key: "location_name", label: "Location" },
  { key: "reference", label: "Reference" },
  { key: "project_name", label: "Project" },
  { key: "delivery_method", label: "Delivery method" },
  { key: "payment_terms_label", label: "Payment terms" },
  { key: "currency_code", label: "Currency" },
  { key: "exchange_rate", label: "Exchange rate", hideOne: true },
  { key: "subtotal", label: "Subtotal", kind: "money" },
  { key: "entity_discount_amount", label: "Discount", kind: "money", hideZero: true },
  { key: "shipping_charge", label: "Shipping", kind: "money", hideZero: true },
  { key: "adjustment", label: "Adjustment", kind: "money", hideZero: true },
  { key: "total", label: "Total", kind: "money" },
  { key: "place_of_supply_with_state_code", label: "Place of supply" },
  { key: "gst_treatment", label: "GST treatment", kind: "status" },
  { key: "gst_identification_number_gstin", label: "GSTIN" },
  { key: "billing_address", label: "Billing address" },
  { key: "billing_city", label: "Billing city" },
  { key: "billing_state", label: "Billing state" },
  { key: "billing_country", label: "Billing country" },
  { key: "billing_phone", label: "Billing phone" },
  { key: "shipping_address", label: "Shipping address" },
  { key: "shipping_city", label: "Shipping city" },
  { key: "shipping_state", label: "Shipping state" },
  { key: "shipping_country", label: "Shipping country" },
  { key: "shipping_phone", label: "Shipping phone" },
  { key: "cf_cc_code", label: "CC code" },
  { key: "cf_tally_reference_id", label: "Tally reference" },
];

function lineOf(row) {
  const currency = row.currency_code || "INR";
  const cancelled = Number(row.quantitycancelled);
  return {
    name: row.item_name || "Item",
    desc: row.item_desc || "",
    sku: row.sku || "—",
    part: row.item_cf_part || "—",
    ordered: formatQty(row.quantityordered),
    invoiced: formatQty(row.quantityinvoiced),
    cancelled: Number.isFinite(cancelled) && cancelled > 0 ? formatQty(cancelled) : "",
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
    number: first.salesorder_number || "Sales order",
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
