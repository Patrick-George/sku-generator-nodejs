const crypto = require("crypto");
const path = require("path");
const { loadEnv } = require("./lib/env");

loadEnv();

const express = require("express");
const session = require("express-session");
const pages = require("./routes/pages");
const admin = require("./routes/admin");
const zoho = require("./routes/zoho");

const app = express();
const port = process.env.PORT || 3000;

app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use("/zoho", zoho);
app.use(express.urlencoded({ extended: true, limit: "20mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(session({
  secret: process.env.SESSION_SECRET || "blastline-sku-session",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 },
}));

const CATALOG_UNLOCK_MS = 12 * 60 * 60 * 1000;
const CATALOG_PREFIXES = ["/books-items", "/books-quotes", "/books-sales", "/books-orders", "/erp-items", "/tally-items", "/compare"];

function catalogOpen(req) {
  return Boolean(req.session.catalogUntil && req.session.catalogUntil > Date.now());
}

function catalogPassword() {
  const password = String(process.env.CATALOG_PASSWORD || process.env.CATALOG_PIN || "").trim();
  return password || null;
}

function passwordMatches(given, expected) {
  const left = Buffer.from(String(given || ""));
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function safeCatalogNext(value) {
  const next = String(value || "");
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/books-items";
  if (CATALOG_PREFIXES.some((prefix) => next === prefix || next.startsWith(`${prefix}/`) || next.startsWith(`${prefix}?`))) return next;
  return "/books-items";
}

function wantsJson(req) {
  const accept = String(req.headers.accept || "");
  return accept.includes("application/json") || req.path.endsWith("/search") || req.path.endsWith("/suggest");
}

app.use((req, res, next) => {
  res.locals.admin = Boolean(req.session.admin);
  res.locals.catalogOpen = catalogOpen(req);
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});

app.get("/login", (req, res) => {
  if (req.session.admin) return res.redirect("/admin");
  res.render("login", { title: "Admin Login", page: "login" });
});

app.post("/login", (req, res) => {
  const expected = process.env.ADMIN_PASSWORD || "admin123";
  if (req.body.password === expected) {
    req.session.admin = true;
    return res.redirect("/admin");
  }
  req.session.flash = { type: "err", text: "Invalid password." };
  res.redirect("/login");
});

app.post("/logout", (req, res) => {
  req.session.admin = false;
  res.redirect("/");
});

app.get("/catalog-password", (req, res) => {
  const next = safeCatalogNext(req.query.next);
  if (catalogOpen(req)) return res.redirect(next);
  res.render("catalog-password", { title: "Catalog password", page: "catalog", next, missing: !catalogPassword() });
});

app.post("/catalog-password", (req, res) => {
  const next = safeCatalogNext(req.body.next);
  const expected = catalogPassword();
  if (!expected) {
    req.session.flash = { type: "err", text: "Catalog password is not set on the server." };
    return res.redirect(`/catalog-password?next=${encodeURIComponent(next)}`);
  }
  if (!passwordMatches(req.body.password, expected)) {
    req.session.flash = { type: "err", text: "Incorrect password." };
    return res.redirect(`/catalog-password?next=${encodeURIComponent(next)}`);
  }
  req.session.catalogUntil = Date.now() + CATALOG_UNLOCK_MS;
  res.redirect(next);
});

app.post("/catalog-lock", (req, res) => {
  delete req.session.catalogUntil;
  res.redirect("/");
});

app.use(CATALOG_PREFIXES, (req, res, next) => {
  if (catalogOpen(req)) return next();
  if (wantsJson(req)) return res.status(401).json({ error: "Password required" });
  res.redirect(`/catalog-password?next=${encodeURIComponent(req.originalUrl)}`);
});

app.use(pages);
app.use("/admin", admin);

const books = require("./lib/books");
const quotes = require("./lib/quotes");
const orders = require("./lib/orders");
const salesOrders = require("./lib/sales-orders");
const erp = require("./lib/erp");
const tally = require("./lib/tally");

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send("Something went wrong.");
});

Promise.all([
  books.prepare().catch((err) => {
    console.error("Books backup did not load.", err);
  }),
  erp.prepare().catch((err) => {
    console.error("ERP items did not load.", err);
  }),
  tally.prepare().catch((err) => {
    console.error("Tally items did not load.", err);
  }),
  quotes.prepare().catch((err) => {
    console.error("Quotes backup did not load.", err);
  }),
  orders.prepare().catch((err) => {
    console.error("Purchase orders backup did not load.", err);
  }),
  salesOrders.prepare().catch((err) => {
    console.error("Sales orders backup did not load.", err);
  }),
]).finally(() => {
  app.listen(port, () => {
    console.log(`Blastline SKU Configurator listening on ${port}`);
  });
});
