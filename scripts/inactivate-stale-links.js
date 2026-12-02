const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const ORG_ID = "60070950161";
const DRY_RUN = process.argv.includes("--dry-run");
const LIMIT = Number((process.argv.find((arg) => arg.startsWith("--limit=")) || "").split("=")[1] || 0);

function envValue(name) {
  const file = path.join(__dirname, "..", ".env");
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1) : "";
}

function text(value) {
  return String(value == null ? "" : value).trim().replace(/\s+/g, " ");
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

function staleItems() {
  const erpDb = new Database(path.join(__dirname, "..", "data", "erp_items.sqlite"), { readonly: true });
  const tallyDb = new Database(path.join(__dirname, "..", "data", "tally_items.sqlite"), { readonly: true });
  const tallyIds = new Set(tallyDb.prepare("select item_id from tally_items").all().map((row) => row.item_id));
  const rows = [];
  for (const row of erpDb.prepare("select item_id, name, raw_json from erp_items").all()) {
    const raw = JSON.parse(row.raw_json || "{}");
    const ref = text(raw.cf_tally_reference_id);
    if (!ref || tallyIds.has(ref)) continue;
    rows.push({ item_id: row.item_id, name: row.name, ref });
  }
  tallyDb.close();
  erpDb.close();
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function markLocalInactive(itemId) {
  const db = new Database(path.join(__dirname, "..", "data", "erp_items.sqlite"));
  const row = db.prepare("select raw_json from erp_items where item_id = ?").get(itemId);
  if (row) {
    const raw = JSON.parse(row.raw_json || "{}");
    raw.status = "inactive";
    db.prepare("update erp_items set status = ?, raw_json = ? where item_id = ?").run("inactive", JSON.stringify(raw), itemId);
  }
  db.close();
}

async function main() {
  const rows = staleItems();
  if (rows.length !== 131) throw new Error(`Expected 131 products with a dead Tally id, found ${rows.length}.`);
  const todo = LIMIT ? rows.slice(0, LIMIT) : rows;
  console.log("ready", todo.length);
  if (DRY_RUN) {
    for (const row of todo) console.log("would inactivate", row.item_id, row.name);
    return;
  }
  const token = loadToken();
  if (!token.refresh_token) throw new Error("Zoho ERP credentials are missing from .env.");
  if (!token.access_token) await refresh(token);
  let updated = 0;
  let already = 0;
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
    const liveRef = tallyRefOf(live);
    if (liveRef !== row.ref) {
      skipped += 1;
      console.log("skipped", row.item_id, row.name, "tally id changed");
      continue;
    }
    if (text(live.status).toLowerCase() === "inactive") {
      already += 1;
      markLocalInactive(row.item_id);
      console.log("already inactive", row.item_id, row.name);
      continue;
    }
    const result = await api(token, `/erp/v3/items/${row.item_id}?organization_id=${ORG_ID}`, {
      method: "PUT",
      body: JSON.stringify({ name: live.name, rate: live.rate, status: "inactive" }),
    });
    if (result.status >= 200 && result.status < 300 && result.body.code === 0) {
      updated += 1;
      markLocalInactive(row.item_id);
      console.log("inactive", row.item_id, row.name);
    } else {
      failed += 1;
      console.log("failed", row.item_id, result.status, result.body.message || result.body.code);
      if (result.status !== 400 && updated === 0) break;
    }
    await sleep(result.status === 429 ? 5000 : 350);
  }
  console.log("done", { updated, already, skipped, failed, ready: todo.length });
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
