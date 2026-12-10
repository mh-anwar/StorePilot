// Hourly reconciliation catches outcomes whose webhook never arrived.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { MockShopifyAdmin } from "../../app/lib/demo/mock-admin";
import { acquireLease } from "../../app/lib/job-lock.server";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { queueHourlyReconcile, RECONCILE_LOCK, reconcileAll } from "../../app/lib/jobs/reconcile.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { demoShop } from "../../app/lib/demo/fixtures";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

beforeEach(resetDb);
afterEach(() => setAdminProvider(null));

async function storeWithOpenDispute(domain = "test-store.myshopify.com") {
  const ctx = await makeStore({ domain });
  await syncDisputes(ctx);
  const open = await prisma.dispute.findFirstOrThrow({
    where: { shopId: ctx.shop.id, status: { in: ["NEEDS_RESPONSE", "UNDER_REVIEW"] } },
  });
  return { ctx, open };
}

describe("reconcile", () => {
  it("flips a dispute to WON when the outcome webhook was missed", async () => {
    const { ctx, open } = await storeWithOpenDispute();
    setAdminProvider(async (shop) => (shop.id === ctx.shop.id ? ctx.admin : null));
    // The bank decides; Shopify's webhook never reaches us.
    ctx.admin.setStatus(open.shopifyId, "WON");

    const { deduped } = await queueHourlyReconcile(NOW);
    expect(deduped).toBe(false);
    expect((await queueHourlyReconcile(NOW)).deduped).toBe(true);
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });

    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: open.id } });
    expect(row.status).toBe("WON");
    expect(row.finalizedOn).not.toBeNull();
    // Same activity a webhook would have written.
    const outcome = await prisma.activity.findFirstOrThrow({ where: { disputeId: open.id, kind: "outcome" } });
    expect(outcome.message).toMatch(/ won\.$/);
    expect(JSON.parse(outcome.meta!)).toEqual({ from: open.status, to: "WON" });
    // Lock released after the run.
    expect(await prisma.jobLock.count()).toBe(0);
  });

  it("only re-reads open disputes, and is a no-op when nothing changed", async () => {
    const { ctx } = await storeWithOpenDispute();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { timezone: "America/Toronto" } });
    const openCount = await prisma.dispute.count({
      where: { shopId: ctx.shop.id, status: { in: ["NEEDS_RESPONSE", "UNDER_REVIEW"] } },
    });
    const before = ctx.admin.calls.length;
    const r = await reconcileAll({ adminFor: async () => ctx.admin });
    expect(r).toEqual({ shops: 1, checked: openCount, changed: 0, failures: 0 });
    const reads = ctx.admin.calls.slice(before);
    expect(reads.every((c) => c.operation === "StorePilotDispute")).toBe(true);
    expect(reads).toHaveLength(openCount);
  });

  it("never applies a stale status over a final one", async () => {
    const { ctx, open } = await storeWithOpenDispute();
    ctx.admin.setStatus(open.shopifyId, "LOST");
    await reconcileAll({ adminFor: async () => ctx.admin });
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: open.id } })).status).toBe("LOST");
    // LOST is no longer open, so the next run doesn't even ask about it.
    const before = ctx.admin.calls.length;
    await reconcileAll({ adminFor: async () => ctx.admin });
    expect(ctx.admin.calls.slice(before).some((c) => c.variables.id === open.shopifyId)).toBe(false);
  });

  it("skips demo and uninstalled shops, and keeps going when one shop fails", async () => {
    const a = await storeWithOpenDispute("a.myshopify.com");
    const b = await storeWithOpenDispute("b.myshopify.com");
    const c = await storeWithOpenDispute("c.myshopify.com");
    const d = await storeWithOpenDispute("d.myshopify.com");
    await prisma.shop.update({ where: { id: c.ctx.shop.id }, data: { isDemo: true } });
    await prisma.shop.update({ where: { id: d.ctx.shop.id }, data: { uninstalledAt: new Date() } });
    for (const s of [a, b, c, d]) s.ctx.admin.setStatus(s.open.shopifyId, "WON");

    const asked: string[] = [];
    const r = await reconcileAll({
      adminFor: async (shop) => {
        asked.push(shop.domain);
        if (shop.id === a.ctx.shop.id) throw new Error("token expired");
        return [b, c, d].find((s) => s.ctx.shop.id === shop.id)!.ctx.admin;
      },
    });
    expect(asked.sort()).toEqual(["a.myshopify.com", "b.myshopify.com"]);
    expect(r).toMatchObject({ shops: 1, changed: 1, failures: 1 });
    const status = async (s: typeof a) => (await prisma.dispute.findUniqueOrThrow({ where: { id: s.open.id } })).status;
    expect(await status(b)).toBe("WON");
    expect(await status(a)).not.toBe("WON");
    expect(await status(c)).not.toBe("WON");
    expect(await status(d)).not.toBe("WON");
  });

  it("is skipped while another run holds the lock", async () => {
    const { ctx, open } = await storeWithOpenDispute();
    setAdminProvider(async () => ctx.admin);
    ctx.admin.setStatus(open.shopifyId, "WON");
    const lease = await acquireLease(RECONCILE_LOCK);
    expect(lease).not.toBeNull();
    await queueHourlyReconcile(NOW);
    expect(await runJobsOnce()).toMatchObject({ done: 1 });
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: open.id } })).status).not.toBe("WON");
    await lease!.release();
  });

  it("fills a missing time zone once, even for a shop with no open disputes", async () => {
    const ctx = await makeStore({ domain: "quiet.myshopify.com" });
    ctx.admin.setShop({ ...demoShop(), ianaTimezone: "America/Toronto" });
    const before = ctx.admin.calls.length;
    await reconcileAll({ adminFor: async () => ctx.admin });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).timezone).toBe("America/Toronto");
    expect(ctx.admin.calls.slice(before).map((c) => c.operation)).toEqual(["StorePilotShop"]);
    // Filled: the next run doesn't ask again.
    await reconcileAll({ adminFor: async () => ctx.admin });
    expect(ctx.admin.calls.length).toBe(before + 1);
  });

  it("leaves an invalid time zone from Shopify as null", async () => {
    const ctx = await makeStore({ domain: "odd.myshopify.com" });
    ctx.admin.setShop({ ...demoShop(), ianaTimezone: "Eastern Time" });
    await reconcileAll({ adminFor: async () => ctx.admin });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).timezone).toBeNull();
  });

  it("leaves shops without Admin API access alone", async () => {
    const { open } = await storeWithOpenDispute();
    const r = await reconcileAll({ adminFor: async () => null });
    expect(r).toEqual({ shops: 0, checked: 0, changed: 0, failures: 0 });
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: open.id } })).status).toBe(open.status);
    expect(new MockShopifyAdmin()).toBeTruthy();
  });
});
