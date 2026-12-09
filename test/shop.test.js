const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const pdfs = require("../lib/private-pdfs");
const calls = [];
let checkoutInput;
let currentSession;
let unavailable = new Set();
const Stripe = require("stripe");
require.cache[require.resolve("stripe")].exports = class TestStripe {
  constructor() {
    this.checkout = { sessions: {
      create: async input => {
        checkoutInput = input;
        return { url: "https://checkout.stripe.com/example" };
      },
      retrieve: async () => {
        if (!currentSession) throw Object.assign(new Error(), { code: "resource_missing" });
        return currentSession;
      },
    } };
  }
};
pdfs.findPdf = async (product, download) => {
  calls.push([product.pdfPathname, download]);
  if (unavailable.has(product.productId)) return null;
  return download ? { nombre: product.nombre, archivo: product.pdfPathname.split("/").at(-1), url: "https://example.test/file" } : true;
};

const checkout = require("../api/create-checkout-session");
const download = require("../api/get-download");
const { PRODUCTS } = require("../lib/products");

async function request(handler, req) {
  const result = { headers: {} };
  await handler(req, {
    setHeader(name, value) { result.headers[name] = value; },
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
  });
  return result;
}

test("catalogue matches the server products and prices", () => {
  const ctx = { window: {} };
  vm.runInNewContext(readFileSync("shop-catalog.js", "utf8"), ctx);
  const { ShopCatalog } = ctx.window;
  assert.equal(Object.values(ShopCatalog).filter(p => p.core && !p.includes).length, 13);
  for (const [id, item] of Object.entries(ShopCatalog)) {
    assert.equal(item.p, PRODUCTS[id].precioCentimos);
    assert.equal(item.n, PRODUCTS[id].nombre);
  }
  assert.equal(ShopCatalog["inspired-by-68"].p, 1490);
  assert.equal(ShopCatalog["inspired-by-68"].p + ShopCatalog["calendario-12-citas"].p - ShopCatalog["pack-citas"].p, 390);
  assert.equal(PRODUCTS["calendario-12-citas"].pdfPathname, "edicion-adviento-v2/calendario-12-citas.pdf");
  assert.equal(new Set(Object.values(PRODUCTS).filter(p => p.pdfPathname).map(p => p.pdfPathname)).size, 15);
});

test("checkout checks all order files, marks the welcome gift for verification and rejects live keys", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  const order = { method: "POST", body: { productIds: ["calendario-12-citas"], welcomeGift: true } };
  assert.equal((await request(checkout, order)).status, 503);
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  unavailable = new Set(["calendario-12-citas"]);
  assert.equal((await request(checkout, order)).status, 409);
  assert.equal(checkoutInput, undefined);

  unavailable.clear();
  calls.length = 0;
  const result = await request(checkout, order);
  assert.equal(result.status, 200);
  assert.deepEqual(calls, [["edicion-adviento-v2/calendario-12-citas.pdf", undefined]]);
  assert.equal(checkoutInput.line_items[0].price_data.unit_amount, 890);
  assert.equal(checkoutInput.metadata.deliverIds, "calendario-12-citas");
  assert.equal(checkoutInput.metadata.welcomeEligible, "1");
  assert.equal((await request(checkout, { method: "POST", body: { productIds: ["12-mini-citas"] } })).status, 400);
});

test("the escape room costs €7.90 and uses the private download flow", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  unavailable.clear();
  calls.length = 0;
  const purchase = await request(checkout, { method: "POST", body: { productIds: ["el-ultimo-tren"] } });
  assert.equal(purchase.status, 200);
  assert.equal(checkoutInput.line_items[0].price_data.unit_amount, 790);
  assert.equal(checkoutInput.metadata.welcomeEligible, "1");
  const pathname = "edicion-adviento-v2/el-ultimo-tren.pdf";
  assert.deepEqual(calls, [[pathname, undefined]]);

  currentSession = { mode: "payment", payment_status: "paid", metadata: { deliverIds: "el-ultimo-tren" } };
  const result = await request(download, { method: "GET", query: { session_id: "cs_test_escape" } });
  assert.equal(result.status, 200);
  assert.equal(result.body.descargas[0].archivo, "el-ultimo-tren.pdf");
  assert.deepEqual(calls.at(-1), [pathname, true]);
  currentSession = undefined;
});

test("checkout totals include the optional questions PDF", async () => {
  const productIds = ["calendario-52-citas", "calendario-12-citas", "kit-navidad-pareja", "kit-noche-cita-casa", "50-preguntas-picantes"];
  const result = await request(checkout, { method: "POST", body: { productIds } });
  assert.equal(result.status, 200);
  assert.equal(checkoutInput.line_items.reduce((sum, line) => sum + line.price_data.unit_amount, 0), 4250);
  assert.equal(checkoutInput.metadata.deliverIds.split(",").at(-1), "50-preguntas-picantes");
});

test("download rejects unpaid orders and lists paid legacy and partial orders", async () => {
  const req = { method: "GET", query: { session_id: "cs_test_fixture" } };
  assert.equal((await request(download, { method: "GET" })).status, 400);
  assert.equal((await request(download, req)).status, 404);
  calls.length = 0;
  currentSession = { mode: "payment", payment_status: "unpaid" };
  assert.equal((await request(download, req)).status, 402);
  assert.equal(calls.length, 0);
  currentSession = { mode: "payment", payment_status: "paid", metadata: { productId: "calendario-12-citas" } };
  const result = await request(download, req);
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal(result.body.descargas[0].archivo, "calendario-12-citas.pdf");
  assert.equal(result.body.expiraEn, 600);

  currentSession.metadata = { deliverIds: "calendario-12-citas,12-mini-citas" };
  unavailable = new Set(["12-mini-citas"]);
  const partial = await request(download, req);
  assert.equal(partial.body.descargas.length, 1);
  assert.deepEqual(partial.body.pendientes, ["12 mini citas"]);
});

test("production requires a live key and keeps the same order validation", async () => {
  process.env.VERCEL_ENV = "production";
  const order = { method: "POST", body: { productIds: ["calendario-12-citas"] } };
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  assert.equal((await request(checkout, order)).status, 503);
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  unavailable.clear();
  assert.equal((await request(checkout, order)).status, 200);
  assert.equal(checkoutInput.line_items[0].price_data.unit_amount, 890);
  delete process.env.VERCEL_ENV;
});

require.cache[require.resolve("stripe")].exports = Stripe;

test("charges for a pack once and delivers both individual PDFs", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  unavailable.clear();
  const buy = productIds => request(checkout, { method: "POST", body: { productIds } });
  assert.equal((await buy(["pack-citas"])).status, 200);
  assert.equal(checkoutInput.line_items.length, 1);
  assert.equal(checkoutInput.line_items[0].price_data.unit_amount, 1990);
  assert.equal(checkoutInput.metadata.deliverIds, "inspired-by-68,calendario-12-citas");
  assert.equal((await buy(["pack-citas", "inspired-by-68"])).status, 400);
});

test("includes the seasonal gift at no charge and rejects ineligible selections", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-11-27T13:00:00Z"));
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  unavailable.clear();
  const buy = body => request(checkout, { method: "POST", body });
  const productIds = ["pack-navidad"];
  assert.equal((await buy({ productIds, christmasGift: "bingo-pareja" })).status, 200);
  assert.deepEqual(checkoutInput.line_items.map(item => item.price_data.unit_amount), [1590]);
  assert.equal(checkoutInput.metadata.deliverIds, "calendario-adviento-parejas,kit-navidad-pareja,bingo-pareja");
  assert.equal((await buy({ productIds, christmasGift: "inspired-by-68" })).status, 400);
  assert.equal((await buy({ productIds, christmasGift: "kit-navidad-pareja" })).status, 400);
  assert.equal((await buy({ productIds: ["bingo-pareja"], christmasGift: "cuponera-experiencias" })).status, 400);
  Date.now.mock.mockImplementation(() => Date.parse("2026-12-25T23:00:00Z"));
  assert.equal((await buy({ productIds, christmasGift: "bingo-pareja" })).status, 400);
});
