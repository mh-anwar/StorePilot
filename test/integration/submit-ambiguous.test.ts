// Shopify takes the submit but the reply is lost (timeout, dropped connection)
// before StorePilot records it. The dispute must not stay "needs response"
// with alerts firing and a retry that says "already submitted".
import { beforeEach, expect, it } from "vitest";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { draftEvidence, sendToShopify } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { detailAction } from "../../app/lib/handlers.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const post = (fields: Record<string, string>) =>
  new Request("http://app.test/x", { method: "POST", body: new URLSearchParams(fields) });

async function openDispute() {
  const ctx = await makeStore({ plan: "pro" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1044" } });
  await draftEvidence(ctx, d.id);
  return { ctx, d };
}

type Ctx = Awaited<ReturnType<typeof openDispute>>["ctx"];

/** Runs the evidence mutation against the mock (so Shopify has it), then throws as if the reply was lost. */
function lostReplyAdmin(ctx: Ctx, opts: { failReRead?: boolean } = {}): AdminClient {
  return {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("disputeEvidenceUpdate")) {
        await ctx.admin.graphql(q, v);
        throw new Error("socket hang up");
      }
      if (opts.failReRead && q.includes("StorePilotDispute(")) throw new Error("still down");
      return ctx.admin.graphql<T>(q, v);
    },
  };
}

it("marks the dispute submitted when Shopify took the submit but the reply was lost", async () => {
  const { ctx, d } = await openDispute();
  const result = await sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx) }, d.id, { uncategorizedText: "Letter" }, { submit: true });
  expect(result).toMatchObject({ submitted: true });

  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id }, include: { drafts: true } });
  expect(row.status).toBe("UNDER_REVIEW");
  expect(row.evidenceSentOn).not.toBeNull();
  expect(row.drafts.find((x) => x.version === result.version)?.submittedAt).not.toBeNull();
  const log = await prisma.activity.findFirstOrThrow({ where: { disputeId: d.id, kind: "submitted" } });
  expect(log.message).toMatch(/reply was lost/);
});

it("the same through the dispute page: the merchant sees success, not an error", async () => {
  const { ctx, d } = await openDispute();
  const r = await detailAction({ ...ctx, admin: lostReplyAdmin(ctx) }, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
  expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/submitted/) });
});

it("still reports the error when the re-read fails too", async () => {
  const { ctx, d } = await openDispute();
  await expect(
    sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx, { failReRead: true }) }, d.id, { uncategorizedText: "Letter" }, { submit: true }),
  ).rejects.toThrow(/socket hang up/);
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(row.evidenceSentOn).toBeNull();
  expect(row.status).toBe("NEEDS_RESPONSE");
});

it("a retry after a lost reply ('already submitted' from Shopify) records the submission instead of failing", async () => {
  const { ctx, d } = await openDispute();
  // First attempt: lost reply and the re-read failed, so the row is still open locally.
  await expect(
    sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx, { failReRead: true }) }, d.id, { uncategorizedText: "Letter" }, { submit: true }),
  ).rejects.toThrow();
  // Retry: Shopify answers with a userError, StorePilot asks and finds it submitted.
  const r = await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
  expect(r).toMatchObject({ ok: true });
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(row.status).toBe("UNDER_REVIEW");
  expect(row.evidenceSentOn).not.toBeNull();
  // Shopify got exactly one submit that took effect.
  expect(await prisma.activity.count({ where: { disputeId: d.id, kind: "error" } })).toBe(0);
});

it("a plain rejection (dispute not submitted in Shopify) still fails", async () => {
  const { ctx, d } = await openDispute();
  const rejecting: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("disputeEvidenceUpdate")) {
        return { disputeEvidenceUpdate: { disputeEvidence: null, userErrors: [{ field: null, message: "Bad input" }] } } as T;
      }
      return ctx.admin.graphql<T>(q, v);
    },
  };
  await expect(sendToShopify({ ...ctx, admin: rejecting }, d.id, { uncategorizedText: "Letter" }, { submit: true })).rejects.toThrow(
    /Bad input/,
  );
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } })).evidenceSentOn).toBeNull();
});
