const path = require("path");
const { createDocuments, fieldsOf, firstFilled, formatMoney, formatQty, formatTax } = require("./documents");

const docs = createDocuments({
  dbFile: process.env.PURCHASE_ORDERS_DB || path.join(__dirname, "..", "data", "Purchase_Orders.sqlite"),
  table: "purchase_orders",
  idColumn: "purchase_order_id",
  numberColumn: "purchase_order_number",
  dateColumn: "purchase_order_date",
  statusColumn: "purchase_order_status",
  partyColumn: "vendor_name",
  totalColumn: "total",
  currencyColumn: "currency_code",
  extras: [{ column: "cf_po_type", key: "type" }],
  searchColumns: [
    "purchase_order_number", "vendor_name", "vendor_number", "reference", "reference_no",
    "item_name", "item_desc", "sku", "item_cf_part", "cf_buyer_name", "cf_po_type",
  ],
  statusOrder: ["Draft", "Issued", "Partially Billed", "Billed", "Cancelled"],
  missingMessage: "Purchase orders backup file was not deployed.",
  openMessage: "Could not open the purchase orders backup.",
});

const HEADER = [
  { key: "purchase_order_date", label: "Date", kind: "date" },
  { key: "delivery_date", label: "Delivery date", kind: "date" },
  { key: "expected_arrival_date", label: "Expected arrival", kind: "date" },
  { key: "purchase_order_status", label: "Status", kind: "status" },
  { key: "vendor_name", label: "Vendor" },
  { key: "vendor_number", label: "Vendor #" },
  { key: "cf_po_type", label: "PO type" },
  { key: "cf_buyer_name", label: "Buyer" },
  { key: "cf_buyer_phone_no", label: "Buyer phone" },
  { key: "location_name", label: "Location" },
  { key: "reference", label: "Reference" },
  { key: "reference_no", label: "Reference no" },
  { key: "payment_terms_label", label: "Payment terms" },
  { key: "shipment_preference", label: "Shipment" },
  { key: "currency_code", label: "Currency" },
  { key: "exchange_rate", label: "Exchange rate", hideOne: true },
  { key: "entity_discount_amount", label: "Discount", kind: "money", hideZero: true },
  { key: "adjustment", label: "Adjustment", kind: "money", hideZero: true },
  { key: "total", label: "Total", kind: "money" },
  { key: "gst_treatment", label: "GST treatment", kind: "status" },
  { key: "gst_identification_number_gstin", label: "GSTIN" },
  { key: "source_of_supply", label: "Source of supply" },
  { key: "destination_of_supply", label: "Destination of supply" },
  { key: "submitted_by", label: "Submitted by" },
  { key: "submitted_date", label: "Submitted", kind: "date" },
  { key: "approved_by", label: "Approved by" },
  { key: "approved_date", label: "Approved", kind: "date" },
  { key: "attention", label: "Attention" },
  { key: "address", label: "Address" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "country", label: "Country" },
  { key: "code", label: "Postal code" },
  { key: "phone", label: "Phone" },
  { key: "deliver_to_customer", label: "Deliver to customer" },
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
    received: formatQty(row.quantityreceived),
    billed: formatQty(row.quantitybilled),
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
    number: first.purchase_order_number || "Purchase order",
    party: first.vendor_name || "",
    lines: rows.map(lineOf),
    summary: fieldsOf(first, HEADER),
    blocks: [
      { label: "Delivery instructions", text: firstFilled(rows, "delivery_instructions") },
      { label: "Terms", text: firstFilled(rows, "terms_and_conditions") },
    ].filter((block) => block.text),
  };
}

module.exports = { ...docs, present };
