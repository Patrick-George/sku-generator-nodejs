const path = require("path");
const catalog = require("./catalog");

const db = catalog.createCatalog({
  dbFile: process.env.ERP_DB || path.join(__dirname, "..", "data", "erp_items.sqlite"),
  itemsTable: "erp_items",
  metaTable: "erp_meta",
  missingMessage: "ERP item file was not deployed.",
  openMessage: "Could not open the ERP items.",
  extraColumns: ["group_name"],
  writable: true,
});

let cachedSchema = null;

function fieldSchema() {
  if (cachedSchema) return cachedSchema;
  const loaded = db.all();
  if (!loaded.ready) return { custom: [], extra: [] };
  cachedSchema = catalog.fieldSchema(loaded.rows.map((row) => row.raw));
  return cachedSchema;
}

module.exports = {
  ...db,
  summaryOf: catalog.summaryOf,
  customFieldsOf: catalog.customFieldsOf,
  locationsOf: catalog.locationsOf,
  extraFields: catalog.extraFields,
  fieldSchema,
  formatValue: catalog.formatValue,
};
