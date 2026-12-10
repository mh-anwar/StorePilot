// Late app/uninstalled and shop/redact deliveries after a quick reinstall, and
// the webhook routes' branches (no admin context, unknown or uninstalled shop).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCompliance } from "../../app/lib/gdpr.server";
import { markUninstalled, onInstalled } from "../../app/lib/shop.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

// The routes only use authenticate.webhook; each test says what it returns.
const webhook = vi.fn();
vi.mock("../../app/shopify.server", () => ({ authenticate: { webhook: (r: Request) => webhook(r) } }));
const uninstalledRoute = await import("../../app/routes/webhooks.app.uninstalled");
const complianceRoute = await import("../../app/routes/webhooks.compliance");

beforeEach(async () => {
  await resetDb();
  webhook.mockReset();
});

const HOUR = 60 * 60 * 1000;
const args = (request: Request) => ({ request, params: {}, context: {} }) as never;
const post = (headers: Record<string, string> = {}) => new Request("http://app.test/webhooks", { method: "POST", headers });
const session = (shop: string, id = "offline_" + shop) =>
  prisma.session.create({ data: { id, shop, state: "", accessToken: "t" } });

/** A shop that was uninstalled an hour ago and reinstalled a minute ago. */
async function reinstalledShop() {
  const ctx = await makeStore({ plan: "free" });
  await prisma.shop.update({
    where: { id: ctx.shop.id },
    data: { installedAt: new Date(Date.now() - 30 * 24 * HOUR), uninstalledAt: new Date(Date.now() - HOUR) },
  });
  await onInstalled(ctx.shop.domain, ctx.admin);
  await session(ctx.shop.domain);
  return ctx;
}

describe("late app/uninstalled", () => {
  it("is ignored when it was raised before the latest install", async () => {
    const ctx = await reinstalledShop();
    const r = await markUninstalled(ctx.shop.domain, new Date(Date.now() - HOUR));
    expect(r.ignored).toBe(true);
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(1);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).uninstalledAt).toBeNull();
  });

  it("still uninstalls when it was raised after the install", async () => {
    const ctx = await reinstalledShop();
    const r = await markUninstalled(ctx.shop.domain, new Date(Date.now() + 1000));
    expect(r.ignored).toBe(false);
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(0);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).uninstalledAt).not.toBeNull();
  });

  it("without a time (or an unreadable one) behaves as before", async () => {
    const ctx = await reinstalledShop();
    await markUninstalled(ctx.shop.domain, "not a date");
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(0);
  });
});

describe("shop/redact after a reinstall", () => {
  it("never wipes a shop reinstalled after the uninstall the request is about", async () => {
    const ctx = await reinstalledShop();
    // Shopify raises shop/redact 48 hours after the uninstall.
    const r = await handleCompliance("shop/redact", ctx.shop.domain, {}, { triggeredAt: new Date(Date.now() + 47 * HOUR) });
    expect(r).toMatchObject({ shopDeleted: false, skipped: true });
    expect(await prisma.shop.count({ where: { id: ctx.shop.id } })).toBe(1);
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id } })).toBeGreaterThan(0);
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(1);
    const rec = await prisma.gdprRequest.findFirstOrThrow({ where: { topic: "shop/redact" } });
    expect(rec.status).toBe("skipped");
  });

  it("is safe by default without a triggered-at time too", async () => {
    const ctx = await reinstalledShop();
    await handleCompliance("shop/redact", ctx.shop.domain, {});
    expect(await prisma.shop.count({ where: { id: ctx.shop.id } })).toBe(1);
  });

  it("wipes an uninstalled shop", async () => {
    const ctx = await makeStore();
    await markUninstalled(ctx.shop.domain);
    await handleCompliance("shop/redact", ctx.shop.domain, {}, { triggeredAt: new Date() });
    expect(await prisma.shop.count()).toBe(0);
  });

  it("wipes a shop still marked installed long ago (the uninstall webhook was missed)", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { installedAt: new Date(Date.now() - 30 * 24 * HOUR) } });
    await handleCompliance("shop/redact", ctx.shop.domain, {}, { triggeredAt: new Date() });
    expect(await prisma.shop.count()).toBe(0);
  });
});

describe("webhooks.app.uninstalled route", () => {
  it("works with no admin context and no session (the normal case after uninstall)", async () => {
    const ctx = await makeStore({ plan: "pro" });
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "APP_UNINSTALLED", payload: {}, admin: undefined, session: undefined });
    const res = await uninstalledRoute.action(args(post()));
    expect(res.status).toBe(200);
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
    expect(shop.uninstalledAt).not.toBeNull();
    expect(shop.plan).toBe("free");
  });

  it("a repeat delivery for an already uninstalled shop is a no-op", async () => {
    const ctx = await makeStore();
    await markUninstalled(ctx.shop.domain);
    const first = (await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).uninstalledAt;
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "APP_UNINSTALLED", payload: {} });
    expect((await uninstalledRoute.action(args(post()))).status).toBe(200);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).uninstalledAt).toEqual(first);
  });

  it("an unknown shop answers 200 and creates nothing", async () => {
    webhook.mockResolvedValue({ shop: "never-installed.myshopify.com", topic: "APP_UNINSTALLED", payload: {} });
    expect((await uninstalledRoute.action(args(post()))).status).toBe(200);
    expect(await prisma.shop.count()).toBe(0);
  });

  it("uses triggeredAt from authenticate.webhook to ignore a late delivery", async () => {
    const ctx = await reinstalledShop();
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "APP_UNINSTALLED", payload: {}, triggeredAt: new Date(Date.now() - HOUR).toISOString() });
    await uninstalledRoute.action(args(post()));
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(1);
  });

  it("falls back to the X-Shopify-Triggered-At header", async () => {
    const ctx = await reinstalledShop();
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "APP_UNINSTALLED", payload: {} });
    await uninstalledRoute.action(args(post({ "X-Shopify-Triggered-At": new Date(Date.now() - HOUR).toISOString() })));
    expect(await prisma.session.count({ where: { shop: ctx.shop.domain } })).toBe(1);
  });

  it("an invalid HMAC (authenticate throws a 401 Response) is passed through", async () => {
    webhook.mockRejectedValue(new Response(null, { status: 401 }));
    const thrown = await uninstalledRoute.action(args(post())).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(401);
  });
});

describe("webhooks.compliance route", () => {
  it("handles customers/redact for an uninstalled shop with no admin context", async () => {
    const ctx = await makeStore();
    await markUninstalled(ctx.shop.domain);
    webhook.mockResolvedValue({
      shop: ctx.shop.domain, topic: "CUSTOMERS_REDACT", payload: { customer: { id: 7741 }, orders_to_redact: [5141] },
      admin: undefined, webhookId: "w-1",
    });
    expect((await complianceRoute.action(args(post()))).status).toBe(200);
    expect((await complianceRoute.action(args(post()))).status).toBe(200); // retry
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/redact" } })).toBe(1);
  });

  it("dedupes on the X-Shopify-Webhook-Id header when authenticate doesn't return one", async () => {
    const ctx = await makeStore();
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "CUSTOMERS_REDACT", payload: { customer: { id: 1 } } });
    await complianceRoute.action(args(post({ "X-Shopify-Webhook-Id": "h-1" })));
    await complianceRoute.action(args(post({ "X-Shopify-Webhook-Id": "h-1" })));
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/redact" } })).toBe(1);
  });

  it("a data request for a shop we never had is recorded with an empty export", async () => {
    webhook.mockResolvedValue({
      shop: "gone.myshopify.com", topic: "CUSTOMERS_DATA_REQUEST",
      payload: { customer: { id: 5 }, orders_requested: [], data_request: { id: 9 } },
    });
    expect((await complianceRoute.action(args(post()))).status).toBe(200);
    const row = await prisma.gdprRequest.findFirstOrThrow({ where: { shopDomain: "gone.myshopify.com" } });
    expect(JSON.parse(row.result!)).toMatchObject({ disputes: 0 });
  });

  it("shop/redact for an uninstalled shop wipes it, using the triggered-at time", async () => {
    const ctx = await makeStore();
    await markUninstalled(ctx.shop.domain);
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "SHOP_REDACT", payload: {}, triggeredAt: new Date().toISOString() });
    expect((await complianceRoute.action(args(post()))).status).toBe(200);
    expect(await prisma.shop.count()).toBe(0);
  });

  it("shop/redact after a reinstall leaves the shop alone", async () => {
    const ctx = await reinstalledShop();
    webhook.mockResolvedValue({ shop: ctx.shop.domain, topic: "SHOP_REDACT", payload: {} });
    expect((await complianceRoute.action(args(post()))).status).toBe(200);
    expect(await prisma.shop.count()).toBe(1);
  });
});
