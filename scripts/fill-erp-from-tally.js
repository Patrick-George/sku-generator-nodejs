const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const ORG_ID = "60070950161";
const COO_FIELD_ID = "3765793000000945001";
const DRY_RUN = process.argv.includes("--dry-run");
const LIMIT = Number((process.argv.find((arg) => arg.startsWith("--limit=")) || "").split("=")[1] || 0);
const MAX_UPDATES = Number((process.argv.find((arg) => arg.startsWith("--max-updates=")) || "").split("=")[1] || 0);

function envValue(name) {
  const file = path.join(__dirname, "..", ".env");
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1) : "";
}

function text(value) {
  return String(value == null ? "" : value).trim().replace(/\s+/g, " ");
}

function blank(value) {
  return text(value) === "";
}

function cooOf(item) {
  if (!blank(item.cf_coo)) return text(item.cf_coo);
  const field = (item.custom_fields || []).find((entry) => entry && entry.api_name === "cf_coo");
  return field ? text(field.value) : "";
}

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const parsed = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function loadToken() {
  return {
    access_token: envValue("ZOHO_ERP_ACCESS_TOKEN"),
    refresh_token: envValue("ZOHO_ERP_REFRESH_TOKEN"),
    client_id: envValue("ZOHO_ERP_CLIENT_ID"),
    client_secret: envValue("ZOHO_ERP_CLIENT_SECRET"),
    api_domain: envValue("ZOHO_ERP_API_DOMAIN") || "https://www.zohoapis.in",
  };
}

async function refresh(token) {
  const body = new URLSearchParams({
    refresh_token: token.refresh_token,
    client_id: token.client_id,
    client_secret: token.client_secret,
    grant_type: "refresh_token",
  });
  const response = await fetch("https://accounts.zoho.in/oauth/v2/token", { method: "POST", body });
  const json = await response.json();
  if (!json.access_token) throw new Error(json.error || "Could not refresh the Zoho token.");
  token.access_token = json.access_token;
  return token;
}

async function api(token, path, options = {}, attempt = 0) {
  const response = await fetch(`${token.api_domain}${path}`, {
    ...options,
    headers: {
      Authorization: `Zoho-oauthtoken ${token.access_token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  if (response.status === 401 && attempt < 2) {
    await refresh(token);
    return api(token, path, options, attempt + 1);
  }
  if (response.status === 429 && attempt < 6) {
    await sleep(5000);
    return api(token, path, options, attempt + 1);
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

function candidates(erpRows, tallyById) {
  const rows = [];
  for (const erp of erpRows) {
    const raw = JSON.parse(erp.raw_json || "{}");
    const ref = text(raw.cf_tally_reference_id);
    const tally = tallyById.get(ref);
    if (!tally) continue;
    const tallyRaw = JSON.parse(tally.raw_json || "{}");
    const fills = {};
    if (blank(erp.sku) && text(tally.sku)) fills.sku = text(tally.sku);
    if (blank(erp.part_number) && text(tally.part_number)) fills.part_number = text(tally.part_number);
    if (blank(erp.unit) && text(tally.unit)) fills.unit = text(tally.unit);
    if (blank(erp.hsn_or_sac) && text(tally.hsn_or_sac)) fills.hsn_or_sac = text(tally.hsn_or_sac);
    if (numberOrNull(erp.rate) == null && numberOrNull(tally.rate) != null) fills.rate = numberOrNull(tally.rate);
    if (numberOrNull(erp.purchase_rate) == null && numberOrNull(tally.purchase_rate) != null) fills.purchase_rate = numberOrNull(tally.purchase_rate);
    if (blank(raw.cf_coo) && text(tallyRaw.coo)) fills.coo = text(tallyRaw.coo);
    if (!Object.keys(fills).length) continue;
    rows.push({ item_id: erp.item_id, name: erp.name, fills });
  }
  return rows;
}

function countFills(rows) {
  const counts = {};
  for (const row of rows) {
    for (const key of Object.keys(row.fills)) counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function payload(live, fills, units) {
  const body = { name: live.name, rate: live.rate };
  const applied = [];
  if (fills.sku && blank(live.sku)) {
    body.sku = fills.sku;
    applied.push("sku");
  }
  if (fills.part_number && blank(live.part_number)) {
    body.part_number = fills.part_number;
    applied.push("part_number");
  }
  if (fills.unit && blank(live.unit)) {
    const unit = units.find((name) => name.toLowerCase() === fills.unit.toLowerCase());
    if (unit) {
      body.unit = unit;
      applied.push("unit");
    }
  }
  if (fills.hsn_or_sac && blank(live.hsn_or_sac)) {
    body.hsn_or_sac = fills.hsn_or_sac;
    applied.push("hsn");
  }
  if (fills.rate != null && numberOrNull(live.rate) == null) {
    body.rate = fills.rate;
    applied.push("rate");
  }
  if (fills.purchase_rate != null && numberOrNull(live.purchase_rate) == null) {
    body.purchase_rate = fills.purchase_rate;
    applied.push("cost");
  }
  if (fills.coo && blank(cooOf(live))) {
    body.custom_fields = [{ customfield_id: COO_FIELD_ID, value: fills.coo }];
    applied.push("coo");
  }
  return { body, applied };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const token = loadToken();
  if (!token.refresh_token) throw new Error("Zoho ERP credentials are missing from .env.");
  if (!token.access_token) await refresh(token);
  const unitsResult = await api(token, `/erp/v3/units?organization_id=${ORG_ID}`);
  const units = (unitsResult.body.units || []).map((unit) => unit.unit || unit.name).filter(Boolean);
  const erp = new Database(path.join(__dirname, "..", "data", "erp_items.sqlite"), { readonly: true });
  const tally = new Database(path.join(__dirname, "..", "data", "tally_items.sqlite"), { readonly: true });
  const tallyById = new Map(tally.prepare("select * from tally_items").all().map((row) => [row.item_id, row]));
  const planned = candidates(erp.prepare("select * from erp_items").all(), tallyById);
  console.log("planned", planned.length, JSON.stringify(countFills(planned)));
  if (DRY_RUN) return;
  const todo = LIMIT ? planned.slice(0, LIMIT) : planned;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of todo) {
    const current = await api(token, `/erp/v3/items/${row.item_id}?organization_id=${ORG_ID}`);
    const live = current.body.item;
    if (!live) {
      failed += 1;
      console.log("missing", row.item_id, current.status, current.body.message || "");
      await sleep(400);
      continue;
    }
    const change = payload(live, row.fills, units);
    if (!change.applied.length) {
      skipped += 1;
      continue;
    }
    const result = await api(token, `/erp/v3/items/${row.item_id}?organization_id=${ORG_ID}`, {
      method: "PUT",
      body: JSON.stringify(change.body),
    });
    if (result.status >= 200 && result.status < 300 && result.body.code === 0) {
      updated += 1;
      console.log("updated", row.item_id, change.applied.join(","));
    } else {
      failed += 1;
      console.log("failed", row.item_id, result.status, result.body.message || result.body.code);
    }
    if ((updated + failed) % 25 === 0) console.log("progress", { updated, skipped, failed });
    await sleep(result.status === 429 ? 5000 : 350);
    if (MAX_UPDATES && updated >= MAX_UPDATES) break;
  }
  console.log("done", { updated, skipped, failed, planned: todo.length });
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
