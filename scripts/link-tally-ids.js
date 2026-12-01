const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const ORG_ID = "60070950161";
const DRY_RUN = process.argv.includes("--dry-run");
const KNOWN_ITEM = "3765793000000610799";

function envValue(name) {
  const file = path.join(__dirname, "..", ".env");
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1) : "";
}

function text(value) {
  return String(value == null ? "" : value).trim().replace(/\s+/g, " ");
}

function key(value) {
  return text(value).toLowerCase();
}

function tallyRefOf(item) {
  if (text(item.cf_tally_reference_id)) return text(item.cf_tally_reference_id);
  const field = (item.custom_fields || []).find((entry) => entry && entry.api_name === "cf_tally_reference_id");
  return field ? text(field.value) : "";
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(token, apiPath, options = {}, attempt = 0) {
  const response = await fetch(`${token.api_domain}${apiPath}`, {
    ...options,
    headers: {
      Authorization: `Zoho-oauthtoken ${token.access_token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  if (response.status === 401 && attempt < 2) {
    await refresh(token);
    return api(token, apiPath, options, attempt + 1);
  }
  if (response.status === 429 && attempt < 6) {
    await sleep(5000);
    return api(token, apiPath, options, attempt + 1);
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

function pairs() {
  const erpDb = new Database(path.join(__dirname, "..", "data", "erp_items.sqlite"), { readonly: true });
  const tallyDb = new Database(path.join(__dirname, "..", "data", "tally_items.sqlite"), { readonly: true });
  const tallyRows = tallyDb.prepare("select * from tally_items").all();
  const erpRows = erpDb.prepare("select * from erp_items").all().map((row) => ({
    ...row,
    raw: JSON.parse(row.raw_json || "{}"),
  }));
  const tallyById = new Map(tallyRows.map((row) => [row.item_id, row]));
  const referenced = new Set();
  const noId = [];
  for (const row of erpRows) {
    const ref = text(row.raw.cf_tally_reference_id);
    if (!ref) noId.push(row);
    else if (tallyById.has(ref)) referenced.add(ref);
  }
  const unlinked = tallyRows.filter((row) => !referenced.has(row.item_id));
  function index(rows, field) {
    const map = new Map();
    for (const row of rows) {
      const value = key(row[field]);
      if (!value) continue;
      if (!map.has(value)) map.set(value, []);
      map.get(value).push(row);
    }
    return map;
  }
  const byName = index(unlinked, "name");
  const bySku = index(unlinked, "sku");
  const found = [];
  const skipped = [];
  for (const row of noId) {
    const names = byName.get(key(row.name)) || [];
    const skus = row.sku ? bySku.get(key(row.sku)) || [] : [];
    let tally = null;
    let how = "";
    if (names.length === 1) {
      tally = names[0];
      how = "name";
    } else if (skus.length === 1) {
      tally = skus[0];
      how = "sku";
    }
    if (!tally) continue;
    if (text(row.sku) && text(tally.sku) && key(row.sku) !== key(tally.sku)) {
      skipped.push({ name: row.name, erpSku: row.sku, tallySku: tally.sku });
      continue;
    }
    found.push({
      item_id: row.item_id,
      name: row.name,
      how,
      tally_id: tally.item_id,
      tally_name: tally.name,
    });
  }
  return { found, skipped };
}

async function main() {
  const { found, skipped } = pairs();
  console.log("ready", found.length, "held back", skipped.length);
  for (const row of skipped) console.log("held back", row.name, row.erpSku, "vs", row.tallySku);
  const token = loadToken();
  if (!token.refresh_token) throw new Error("Zoho ERP credentials are missing from .env.");
  if (!token.access_token) await refresh(token);
  const sample = await api(token, `/erp/v3/items/${KNOWN_ITEM}?organization_id=${ORG_ID}`);
  const field = ((sample.body.item || {}).custom_fields || []).find((entry) => entry && entry.api_name === "cf_tally_reference_id");
  if (!field || !field.customfield_id) throw new Error("Could not find the Tally reference field on Zoho.");
  const fieldId = field.customfield_id;
  if (DRY_RUN) {
    for (const row of found) console.log("would link", row.item_id, row.how, row.name);
    return;
  }
  let updated = 0;
  let already = 0;
  let failed = 0;
  for (const row of found) {
    const current = await api(token, `/erp/v3/items/${row.item_id}?organization_id=${ORG_ID}`);
    const live = current.body.item;
    if (!live) {
      failed += 1;
      console.log("missing", row.item_id, current.status, current.body.message || "");
      await sleep(400);
      continue;
    }
    if (tallyRefOf(live)) {
      already += 1;
      console.log("already linked", row.item_id, row.name);
      continue;
    }
    const result = await api(token, `/erp/v3/items/${row.item_id}?organization_id=${ORG_ID}`, {
      method: "PUT",
      body: JSON.stringify({
        name: live.name,
        rate: live.rate,
        custom_fields: [{ customfield_id: fieldId, value: row.tally_id }],
      }),
    });
    if (result.status >= 200 && result.status < 300 && result.body.code === 0) {
      updated += 1;
      console.log("linked", row.item_id, row.name);
    } else {
      failed += 1;
      console.log("failed", row.item_id, result.status, result.body.message || result.body.code);
    }
    await sleep(result.status === 429 ? 5000 : 350);
  }
  console.log("done", { updated, already, failed, ready: found.length });
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
