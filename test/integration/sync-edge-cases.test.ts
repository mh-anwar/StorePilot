// Edge cases in dispute sync, install/uninstall and billing webhooks.
import { beforeEach, describe, expect, it } from "vitest";
import { handleSubscriptionWebhook } from "../../app/lib/billing/billing.server";
import { PLAN_PRO } from "../../app/lib/billing/plan-names";
import { buildPack } from "../../app/lib/disputes/pack.server";
import { packsUsed } from "../../app/lib/disputes/records.server";
import { handleDisputeWebhook, syncDisputes } from "../../app/lib/disputes/sync.server";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { markUninstalled, onInstalled } from "../../app/lib/shop.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

beforeEach(resetDb);

describe("out-of-order dispute webhooks", () => {
  it("a late 'under review' payload doesn't reopen a won dispute or wipe its dates", async () => {
    const ctx = await makeStore();
    // Not added to the mock, so the GraphQL re-read returns null and the payload is used.
    const { dispute } = incomingDemoDispute(NOW, 11);
    const base = webhookPayloadFor(dispute);
    const finalizedOn = new Date(NOW.getTime() - 3600_000).toISOString();
    await handleDisputeWebhook(ctx, { ...base, status: "won", finalized_on: finalizedOn });

    const stale = await handleDisputeWebhook(ctx, {
      ...base,
      status: "under_review",
      finalized_on: null,
      evidence_due_by: null,
      initiated_at: undefined,
    });
    expect(stale.row.status).toBe("WON");
    expect(stale.statusChanged).toBe(false);
    expect(stale.row.finalizedOn?.toISOString()).toBe(finalizedOn);
    expect(stale.row.evidenceDueBy?.toISOString()).toBe(new Date(dispute.evidenceDueBy!).toISOString());
    expect(stale.row.initiatedAt.toISOString()).toBe(new Date(dispute.initiatedAt).toISOString());
    expect(await prisma.activity.count({ where: { kind: "dispute_updated" } })).toBe(0);
  });

  it("corrects a start date guessed from a webhook without initiated_at", async () => {
    const ctx = await makeStore();
    const { dispute } = incomingDemoDispute(NOW, 13);
    const base = webhookPayloadFor(dispute);
    const first = await handleDisputeWebhook(ctx, { ...base, initiated_at: undefined });
    // Stored as "now" for want of anything better.
    expect(first.row.initiatedAt.getTime()).toBeGreaterThan(new Date(dispute.initiatedAt).getTime());
    const later = await handleDisputeWebhook(ctx, base);
    expect(later.row.initiatedAt.toISOString()).toBe(new Date(dispute.initiatedAt).toISOString());
  });

  it("still lets one final outcome replace another (won reversed to lost)", async () => {
    const ctx = await makeStore();
    const { dispute } = incomingDemoDispute(NOW, 12);
    const base = webhookPayloadFor(dispute);
    await handleDisputeWebhook(ctx, { ...base, status: "won", finalized_on: NOW.toISOString() });
    const r = await handleDisputeWebhook(ctx, { ...base, status: "lost", finalized_on: NOW.toISOString() });
    expect(r.row.status).toBe("LOST");
    expect(r.statusChanged).toBe(true);
  });
});

describe("uninstall and reinstall", () => {
  it("drops a paid plan on uninstall, so a reinstall starts on Free", async () => {
    const ctx = await makeStore({ plan: "pro" });
    await markUninstalled(ctx.shop.domain);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).plan).toBe("free");
    const again = await onInstalled(ctx.shop.domain, ctx.admin);
    expect(again.plan).toBe("free");
    expect(again.uninstalledAt).toBeNull();
  });
});

describe("app_subscriptions/update fallback", () => {
  it("doesn't downgrade on a pending or accepted subscription", async () => {
    const ctx = await makeStore({ plan: "pro" });
    for (const status of ["PENDING", "ACCEPTED", "pending"]) {
      const shop = await handleSubscriptionWebhook(ctx.shop.domain, { app_subscription: { name: PLAN_PRO, status } });
      expect(shop?.plan).toBe("pro");
    }
    for (const status of ["DECLINED", "EXPIRED"]) {
      await prisma.shop.update({ where: { id: ctx.shop.id }, data: { plan: "pro" } });
      const shop = await handleSubscriptionWebhook(ctx.shop.domain, { app_subscription: { name: PLAN_PRO, status } });
      expect(shop?.plan).toBe("free");
    }
  });
});

describe("pack usage", () => {
  it("two first builds of the same pack at once use one pack", async () => {
    const ctx = await makeStore();
    await syncDisputes(ctx);
    const d = await prisma.dispute.findFirstOrThrow({ where: { orderName: "#1041" } });
    await Promise.all([buildPack(ctx, d.id), buildPack(ctx, d.id)]);
    expect(await packsUsed(ctx.shop.id)).toBe(1);
    await buildPack(ctx, d.id); // rebuilds stay free
    expect(await packsUsed(ctx.shop.id)).toBe(1);
  });
});

describe("duplicate deliveries", () => {
  it("two disputes/create deliveries at once both succeed and create one row", async () => {
    const ctx = await makeStore();
    const { dispute, order } = incomingDemoDispute(NOW, 13);
    ctx.admin.addDispute(dispute, order);
    const payload = webhookPayloadFor(dispute);
    const results = await Promise.all([handleDisputeWebhook(ctx, payload), handleDisputeWebhook(ctx, payload)]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await prisma.dispute.count()).toBe(1);
    expect(await prisma.activity.count({ where: { kind: "dispute_opened" } })).toBe(1);
  });
});
