// The insights page: one shop's disputes only, real data in the demo, and
// Free shops get the preview and nothing more.
import { beforeEach, expect, it } from "vitest";
import { demoContext, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { insightsFor, insightsLoader } from "../../app/lib/disputes/insights.server";
import { prisma, resetDb } from "../helpers/db";

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});

const NOW = new Date("2026-12-10T12:00:00Z");
let n = 0;

async function shop(domain: string, plan: string) {
  return prisma.shop.create({ data: { domain, plan } });
}

async function dispute(shopId: string, over: Record<string, unknown> = {}) {
  n++;
  return prisma.dispute.create({
    data: {
      shopId,
      shopifyId: `gid://shopify/ShopifyPaymentsDispute/${n}`,
      type: "CHARGEBACK",
      status: "LOST",
      reason: "FRAUDULENT",
      amountCents: 5000,
      currencyCode: "USD",
      initiatedAt: new Date("2026-11-20T00:00:00Z"),
      orderName: `#${1000 + n}`,
      ...over,
    },
  });
}

const snapshot = (title: string, customerId: string) =>
  JSON.stringify({
    createdAt: "2026-11-01T00:00:00Z",
    orderName: "#x",
    sourceName: "web",
    customer: { id: customerId, firstName: "A", lastName: "B", email: "a@example.com", ordersCount: 1, totalSpentCents: 0, createdAt: null },
    shippingAddress: { country: "Canada" },
    lineItems: [{ title, variantTitle: null, sku: null, quantity: 1, unitPriceCents: 5000, requiresShipping: true }],
  });

it("never shows another shop's disputes", async () => {
  const a = await shop("a.myshopify.com", "growth");
  const b = await shop("b.myshopify.com", "growth");
  await dispute(a.id, { reason: "UNRECOGNIZED", customerId: "gid://shopify/Customer/1", snapshot: snapshot("A hat", "gid://shopify/Customer/1") });
  // B: same customer id and a product of its own; none of it may reach A.
  await dispute(b.id, { reason: "PRODUCT_NOT_RECEIVED", customerId: "gid://shopify/Customer/1", orderName: "#B1", snapshot: snapshot("B shoe", "gid://shopify/Customer/1") });
  await dispute(b.id, { reason: "PRODUCT_NOT_RECEIVED", customerId: "gid://shopify/Customer/1", orderName: "#B2", currencyCode: "EUR" });

  const res = await insightsFor(a, NOW);
  if (res.locked) throw new Error("growth should see everything");
  const i = res.insights;
  expect(i.total).toBe(1);
  expect(i.reasons.rows.map((r) => r.reason)).toEqual(["UNRECOGNIZED"]);
  expect(i.repeat.rows).toEqual([]);
  expect(i.products.rows).toEqual([{ label: "A hat", count: 1 }]);
  expect(JSON.stringify(res)).not.toMatch(/B shoe|#B1|#B2|EUR/);
});

it("gives Free the top reasons only, with no actions or order names", async () => {
  const free = await shop("free.myshopify.com", "free");
  for (let k = 0; k < 2; k++) await dispute(free.id, { customerId: "gid://shopify/Customer/9", snapshot: snapshot("Secret product", "gid://shopify/Customer/9") });
  await dispute(free.id, { reason: "UNRECOGNIZED" });

  const res = await insightsFor(free, NOW);
  expect(res.locked).toBe(true);
  if (!res.locked) return;
  expect(res.preview.total).toBe(3);
  expect(res.preview.reasons.map((r) => [r.reason, r.count])).toEqual([
    ["FRAUDULENT", 2],
    ["UNRECOGNIZED", 1],
  ]);
  const text = JSON.stringify(res);
  expect(text).not.toMatch(/Secret product|#10|guides|insights":/);
});

it("shows real insights in the demo", async () => {
  const ctx = await demoContext(new Request("http://app.test/demo/insights", { headers: { Cookie: "sp_demo=0123456789abcdef0123456789abcdef" } }));
  const res = await insightsLoader(ctx);
  expect(res.isDemo).toBe(true);
  expect(res.locked).toBe(false);
  if (res.locked) return;
  expect(res.insights.total).toBeGreaterThan(0);
  expect(res.insights.reasons.action).not.toBeNull();
  expect(res.insights.withPack).toBeGreaterThan(0);
  expect(res.insights.products.rows.length).toBeGreaterThan(0);
});
