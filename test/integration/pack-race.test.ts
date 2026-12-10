// The monthly pack allowance under racing first builds on different disputes.
import { beforeEach, expect, it } from "vitest";
import { periodKey } from "../../app/lib/billing/plans";
import { buildPack, draftEvidence, saveEdits } from "../../app/lib/disputes/pack.server";
import { packsUsed } from "../../app/lib/disputes/records.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { PlanLimitError } from "../../app/lib/errors";
import { detailAction } from "../../app/lib/handlers.server";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

async function freeStoreWithTwoUsed() {
  const ctx = await makeStore({ plan: "free" });
  await syncDisputes(ctx);
  await prisma.usageCounter.create({ data: { shopId: ctx.shop.id, period: periodKey(new Date()), packs: 2 } });
  const open = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", orderId: { not: null } },
    orderBy: { initiatedAt: "asc" },
  });
  expect(open.length).toBeGreaterThanOrEqual(3);
  return { ctx, open };
}

it("with 2 of 3 packs used, first builds on two disputes at once give exactly one PlanLimitError", async () => {
  const { ctx, open } = await freeStoreWithTwoUsed();
  const results = await Promise.allSettled([buildPack(ctx, open[0].id), buildPack(ctx, open[1].id)]);
  const failed = results.filter((r) => r.status === "rejected");
  expect(failed).toHaveLength(1);
  expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(PlanLimitError);
  expect(await packsUsed(ctx.shop.id)).toBe(3);
  // The refused dispute isn't left half-claimed: no snapshot, no claim.
  const rows = await prisma.dispute.findMany({ where: { id: { in: [open[0].id, open[1].id] } } });
  expect(rows.filter((r) => r.snapshot).length).toBe(1);
  expect(rows.filter((r) => r.snapshotAt).length).toBe(1);
});

it("with every pack left, three racing first builds on three disputes charge three, and a fourth is refused", async () => {
  const ctx = await makeStore({ plan: "free" });
  await syncDisputes(ctx);
  const open = await prisma.dispute.findMany({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", orderId: { not: null } } });
  expect(open.length).toBeGreaterThanOrEqual(4);
  const results = await Promise.allSettled(open.slice(0, 4).map((d) => buildPack(ctx, d.id)));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
  expect(await packsUsed(ctx.shop.id)).toBe(3);
});

it("two first builds of the same dispute charge one pack", async () => {
  const { ctx, open } = await freeStoreWithTwoUsed();
  const results = await Promise.allSettled([buildPack(ctx, open[0].id), buildPack(ctx, open[0].id)]);
  expect(results.every((r) => r.status === "fulfilled")).toBe(true);
  expect(await packsUsed(ctx.shop.id)).toBe(3);
});

it("gives the pack back when Shopify doesn't return the order", async () => {
  const { ctx, open } = await freeStoreWithTwoUsed();
  const noOrder: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) =>
      q.includes("StorePilotOrderEvidence") ? ({ order: null } as T) : ctx.admin.graphql<T>(q, v),
  };
  await expect(buildPack({ ...ctx, admin: noOrder }, open[0].id)).rejects.toThrow(/didn't return order/);
  expect(await packsUsed(ctx.shop.id)).toBe(2);
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id: open[0].id } })).snapshotAt).toBeNull();
  // A later build that works is charged normally, and a rebuild is free.
  await buildPack(ctx, open[0].id);
  await buildPack(ctx, open[0].id);
  expect(await packsUsed(ctx.shop.id)).toBe(3);
});

it("gives the pack back when the order read throws", async () => {
  const { ctx, open } = await freeStoreWithTwoUsed();
  const down: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("StorePilotOrderEvidence")) throw new Error("Shopify is down");
      return ctx.admin.graphql<T>(q, v);
    },
  };
  await expect(buildPack({ ...ctx, admin: down }, open[0].id)).rejects.toThrow(/down/);
  expect(await packsUsed(ctx.shop.id)).toBe(2);
});

it("concurrent saves of a draft get consecutive versions instead of a unique-constraint error", async () => {
  const ctx = await makeStore({ plan: "pro" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1044" } });
  await draftEvidence(ctx, d.id); // v1
  const saved = await Promise.all([
    saveEdits(ctx, d.id, { uncategorizedText: "Tab A" }),
    saveEdits(ctx, d.id, { uncategorizedText: "Tab B" }),
    saveEdits(ctx, d.id, { uncategorizedText: "Tab C" }),
  ]);
  expect(saved.map((x) => x.version).sort()).toEqual([2, 3, 4]);
  const versions = (await prisma.evidenceDraft.findMany({ where: { disputeId: d.id }, orderBy: { version: "asc" } })).map((x) => x.version);
  expect(versions).toEqual([1, 2, 3, 4]);
});

it("the draft intent keeps the plan_limit code when drafting has to build a pack and none are left", async () => {
  const { ctx, open } = await freeStoreWithTwoUsed();
  await prisma.usageCounter.updateMany({ where: { shopId: ctx.shop.id }, data: { packs: 3 } });
  const r = await detailAction(ctx, open[0].id, new Request("http://app.test/x", { method: "POST", body: new URLSearchParams({ intent: "draft" }) }));
  expect(r).toMatchObject({ ok: false, code: "plan_limit" });
});
