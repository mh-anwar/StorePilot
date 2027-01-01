// Shopify takes the submit but the reply is lost (timeout, dropped connection)
// before StorePilot records it. The dispute must not stay "needs response"
// with alerts firing and a retry that says "already submitted".
import { beforeEach, expect, it, vi } from "vitest";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { draftEvidence, sendToShopify } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { detailAction, detailLoader } from "../../app/lib/handlers.server";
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

it("locks the dispute using Shopify's timestamp without guessing which letter was submitted", async () => {
  const { ctx, d } = await openDispute();
  const result = await sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx) }, d.id, { uncategorizedText: "Letter" }, { submit: true });
  expect(result).toEqual({ submitted: true, version: null });

  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id }, include: { drafts: true } });
  expect(row.status).toBe("UNDER_REVIEW");
  expect(row.evidenceSentOn?.toISOString()).toBe(ctx.admin.getDispute(d.shopifyId)!.evidenceSentOn);
  expect(row.drafts.every((x) => !x.submittedAt && !x.savedToShopifyAt)).toBe(true);
  const log = await prisma.activity.findFirstOrThrow({ where: { disputeId: d.id, kind: "dispute_updated" } });
  expect(log.message).toMatch(/couldn't verify which version/);
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate")).toHaveLength(1);
});

it("the same through the dispute page: the merchant sees success, not an error", async () => {
  const { ctx, d } = await openDispute();
  const r = await detailAction({ ...ctx, admin: lostReplyAdmin(ctx) }, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
  expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/submitted/) });
});

it("asks the merchant to check Shopify before retrying when the re-read fails too", async () => {
  const { ctx, d } = await openDispute();
  await expect(
    sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx, { failReRead: true }) }, d.id, { uncategorizedText: "Letter" }, { submit: true }),
  ).rejects.toThrow(/Check the dispute in your Shopify admin before trying again/);
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(row.evidenceSentOn).toBeNull();
  expect(row.status).toBe("NEEDS_RESPONSE");
});

it("never credits a revised letter when the first version already reached Shopify", async () => {
  const { ctx, d } = await openDispute();
  // First attempt: lost reply and the re-read failed, so the row is still open locally.
  await expect(
    sendToShopify({ ...ctx, admin: lostReplyAdmin(ctx, { failReRead: true }) }, d.id, { uncategorizedText: "Letter" }, { submit: true }),
  ).rejects.toThrow();
  // A retry from a fresh tab may only read the status, never rewrite the evidence.
  const r = await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Revised letter" }));
  expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/couldn't verify which version/) });
  expect(ctx.admin.evidence.get(d.evidenceId!)?.input.uncategorizedText).toBe("Letter");
  const page = await detailLoader(ctx, d.id);
  expect(page.dispute.status).toBe("UNDER_REVIEW");
  expect(page.editable).toBe(false);
  expect(page.drafts[0].fields.uncategorizedText).toBe("Letter");
  expect(page.versions.every((v) => !v.submittedAt && !v.savedToShopifyAt)).toBe(true);
  expect(page.activity.some((a) => a.kind === "submitted")).toBe(false);
  const again = await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Try again" }));
  expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already submitted/) });
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate")).toHaveLength(1);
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

it("preserves a final outcome and sent date received while the submission was in flight", async () => {
  const { ctx, d } = await openDispute();
  const evidenceSentOn = new Date("2026-12-01T12:00:00Z");
  const finalizedOn = new Date("2026-12-02T12:00:00Z");
  const admin: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      const result = await ctx.admin.graphql<T>(q, v);
      if (q.includes("disputeEvidenceUpdate")) {
        await prisma.dispute.update({ where: { id: d.id }, data: { evidenceSentOn, status: "WON", finalizedOn } });
      }
      return result;
    },
  };
  const result = await sendToShopify({ ...ctx, admin }, d.id, { uncategorizedText: "Letter" }, { submit: true });
  expect(result).toEqual({ submitted: true, version: 2 });
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id }, include: { drafts: true } });
  expect(row).toMatchObject({ status: "WON", evidenceSentOn, finalizedOn });
  expect(row.drafts.filter((v) => v.submittedAt).map((v) => v.version)).toEqual([2]);
});

it("keeps the final status from Shopify when a save is rejected after someone else submitted", async () => {
  const { ctx, d } = await openDispute();
  const remote = ctx.admin.getDispute(d.shopifyId)!;
  remote.evidenceSentOn = new Date().toISOString();
  ctx.admin.setStatus(d.shopifyId, "LOST");
  const r = await detailAction(ctx, d.id, post({ intent: "save_shopify", uncategorizedText: "Late changes" }));
  expect(r).toMatchObject({ message: expect.stringMatching(/couldn't verify which version/) });
  const page = await detailLoader(ctx, d.id);
  expect(page.dispute).toMatchObject({ status: "LOST", finalizedOn: remote.finalizedOn, evidenceSentOn: remote.evidenceSentOn });
  expect(page.editable).toBe(false);
  expect(page.versions.every((v) => !v.submittedAt && !v.savedToShopifyAt)).toBe(true);
});

it.each(["wrong dispute", "wrong evidence", "invalid timestamp"])("ignores a re-read with %s", async (problem) => {
  const { ctx, d } = await openDispute();
  const remote = ctx.admin.getDispute(d.shopifyId)!;
  const admin: AdminClient = {
    graphql: async <T,>(q: string) => {
      if (q.includes("disputeEvidenceUpdate")) throw new Error("reply lost");
      return {
        dispute: {
          ...remote,
          id: problem === "wrong dispute" ? "other" : remote.id,
          disputeEvidence: problem === "wrong evidence" ? { id: "other" } : remote.disputeEvidence,
          evidenceSentOn: problem === "invalid timestamp" ? "unknown" : new Date().toISOString(),
        },
      } as T;
    },
  };
  const result = await detailAction({ ...ctx, admin }, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
  expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/couldn't confirm whether/) });
  const page = await detailLoader(ctx, d.id);
  expect(page.dispute.evidenceSentOn).toBeNull();
  expect(page.versions.every((v) => !v.submittedAt && !v.savedToShopifyAt)).toBe(true);
});

it("never reports a successful save or badges the draft when the mutation returns no evidence", async () => {
  const { ctx, d } = await openDispute();
  const admin: AdminClient = {
    graphql: async <T,>() => ({ disputeEvidenceUpdate: { disputeEvidence: null, userErrors: [] } }) as T,
  };
  const result = await detailAction({ ...ctx, admin }, d.id, post({ intent: "save_shopify", uncategorizedText: "Letter" }));
  expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Check the dispute/) });
  const page = await detailLoader(ctx, d.id);
  expect(page.drafts[0]).toMatchObject({ version: 2, savedToShopifyAt: null, submittedAt: null });
  expect(page.activity.some((a) => a.kind === "saved")).toBe(false);
});

it("recovers from an outage with a status check, without resending or changing the letter", async () => {
  const { ctx, d } = await openDispute();
  const offline = { ...ctx, admin: lostReplyAdmin(ctx, { failReRead: true }) };
  const result = await detailAction(offline, d.id, post({ intent: "submit", uncategorizedText: "Only letter" }));
  expect(result).toMatchObject({ ok: false, code: "check_submission" });
  const before = await detailLoader(ctx, d.id);
  const check = () => post({ intent: "check_submission", uncategorizedText: "Should be ignored" });
  expect(await detailAction(offline, d.id, check())).toMatchObject({ ok: false, code: "check_submission" });
  expect(await detailAction(ctx, d.id, check())).toMatchObject({
    ok: true, message: expect.stringMatching(/couldn't verify which version/),
  });
  const after = await detailLoader(ctx, d.id);
  expect(after.editable).toBe(false);
  expect(after.dispute.status).toBe("UNDER_REVIEW");
  expect(after.versions).toEqual(before.versions);
  expect(after.drafts[0].fields.uncategorizedText).toBe("Only letter");
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate")).toHaveLength(1);
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotDispute")).toHaveLength(1);
  expect(await prisma.jobLock.count()).toBe(0);
});

it("does not let a different shop check the dispute or send a Shopify request", async () => {
  const { d } = await openDispute();
  const other = await makeStore({ domain: "another-shop.myshopify.com" });
  expect(await detailAction(other, d.id, post({ intent: "check_submission" }))).toMatchObject({
    ok: false, error: expect.stringMatching(/doesn't exist in this store/),
  });
  expect(other.admin.calls).toHaveLength(0);
});

it("a check on an open dispute makes no claims about submission and never posts evidence", async () => {
  const { ctx, d } = await openDispute();
  const result = await detailAction(ctx, d.id, post({ intent: "check_submission" }));
  expect(result).toMatchObject({ ok: false, code: "check_submission" });
  const page = await detailLoader(ctx, d.id);
  expect(page.editable).toBe(true);
  expect(page.dispute.evidenceSentOn).toBeNull();
  expect(page.drafts[0].submittedAt).toBeNull();
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate")).toHaveLength(0);
});

it("offers a read-only check if the local transaction fails after Shopify confirms submission", async () => {
  const { ctx, d } = await openDispute();
  const write = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("write failed"));
  try {
    const result = await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
    expect(result).toMatchObject({ ok: false, code: "check_submission", error: expect.stringMatching(/Don't submit again/) });
  } finally {
    write.mockRestore();
  }
  expect(ctx.admin.evidence.get(d.evidenceId!)?.submitted).toBe(true);
  const page = await detailLoader(ctx, d.id);
  expect(page.dispute.evidenceSentOn).toBeNull();
  expect(page.drafts[0].submittedAt).toBeNull();
  expect(await detailAction(ctx, d.id, post({ intent: "check_submission" }))).toMatchObject({ ok: true });
  expect((await detailLoader(ctx, d.id)).editable).toBe(false);
  expect(ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate")).toHaveLength(1);
});

it("keeps the status check available when Shopify reports a prior submission but the read fails", async () => {
  const { ctx, d } = await openDispute();
  ctx.admin.getDispute(d.shopifyId)!.evidenceSentOn = new Date().toISOString();
  const admin: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("StorePilotDispute(")) throw new Error("disconnected");
      return ctx.admin.graphql<T>(q, v);
    },
  };
  const result = await detailAction({ ...ctx, admin }, d.id, post({ intent: "submit", uncategorizedText: "Late" }));
  expect(result).toMatchObject({ ok: false, code: "check_submission", error: expect.stringMatching(/already submitted/) });
  const page = await detailLoader(ctx, d.id);
  expect(page.drafts[0].submittedAt).toBeNull();
  expect(page.dispute.evidenceSentOn).toBeNull();
});

it("keeps a contradictory rejection read-only across another submit", async () => {
  const { ctx, d } = await openDispute();
  let writes = 0;
  const admin: AdminClient = {
    graphql: async <T,>(query: string, variables?: Record<string, unknown>) => {
      if (!query.includes("disputeEvidenceUpdate")) return ctx.admin.graphql<T>(query, variables);
      writes++;
      return { disputeEvidenceUpdate: {
        disputeEvidence: { id: "another-form", submitted: true },
        userErrors: [{ field: null, message: "Already submitted" }],
      } } as T;
    },
  };
  for (const letter of ["First", "Edited"]) {
    const result = await detailAction({ ...ctx, admin }, d.id, post({ intent: "submit", uncategorizedText: letter }));
    expect(result).toMatchObject({ ok: false, code: "check_submission" });
  }
  expect(writes).toBe(1);
});
