// Request-level checks on the shared loaders/actions in handlers.server.ts:
// what a hand-made or repeated request can and can't do.
import { beforeEach, describe, expect, it } from "vitest";
import { setEmailTransport } from "../../app/lib/alerts/email.server";
import { draftEvidence } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { detailAction, detailLoader, settingsAction } from "../../app/lib/handlers.server";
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

const submitCalls = (ctx: Awaited<ReturnType<typeof openDispute>>["ctx"]) =>
  ctx.admin.calls.filter((c) => c.operation === "StorePilotEvidenceUpdate" && (c.variables.input as { submitEvidence?: boolean })?.submitEvidence).length;

describe("dispute actions", () => {
  it("can't touch another store's dispute", async () => {
    const { d } = await openDispute();
    const other = await makeStore({ domain: "other.myshopify.com" });
    for (const intent of ["build", "draft", "save", "save_shopify", "submit", "accept", "fight", "undecide", "save_notes"]) {
      expect(await detailAction(other, d.id, post({ intent, uncategorizedText: "hijacked" }))).toMatchObject({ ok: false });
    }
    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id }, include: { drafts: true } });
    expect(row.decision).toBeNull();
    expect(row.evidenceSentOn).toBeNull();
    expect(row.drafts).toHaveLength(1);
  }, 30_000);

  it("sends evidence once when Submit is pressed twice at the same time", async () => {
    const { ctx, d } = await openDispute();
    const results = await Promise.all([
      detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" })),
      detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" })),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(submitCalls(ctx)).toBe(1);
  });

  it("counts a first pack build once when it's requested twice at the same time", async () => {
    const ctx = await makeStore({ plan: "free" });
    await syncDisputes(ctx);
    const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" } });
    await Promise.all([detailAction(ctx, d.id, post({ intent: "build" })), detailAction(ctx, d.id, post({ intent: "build" }))]);
    expect((await prisma.usageCounter.findFirstOrThrow({ where: { shopId: ctx.shop.id } })).packs).toBe(1);
  });

  it("refuses edits, redrafts and decisions once evidence was submitted", async () => {
    const { ctx, d } = await openDispute();
    expect(await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toMatchObject({ ok: true });
    const versions = await prisma.evidenceDraft.count({ where: { disputeId: d.id } });
    for (const intent of ["save", "draft", "build", "accept", "undecide", "save_notes"]) {
      expect(await detailAction(ctx, d.id, post({ intent, uncategorizedText: "Changed afterwards" }))).toMatchObject({
        ok: false,
        error: expect.stringContaining("already submitted"),
      });
    }
    expect(await prisma.evidenceDraft.count({ where: { disputeId: d.id } })).toBe(versions);
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } })).decision).toBe("FIGHT");
  });

  it("refuses changes to a closed dispute and after the deadline", async () => {
    const { ctx, d } = await openDispute();
    await prisma.dispute.update({ where: { id: d.id }, data: { evidenceDueBy: new Date(Date.now() - 3600_000) } });
    expect(await detailAction(ctx, d.id, post({ intent: "save", uncategorizedText: "Late" }))).toMatchObject({
      ok: false,
      error: expect.stringContaining("deadline has passed"),
    });
    await prisma.dispute.update({ where: { id: d.id }, data: { status: "LOST", evidenceDueBy: null } });
    expect(await detailAction(ctx, d.id, post({ intent: "accept" }))).toMatchObject({ ok: false });
  });

  it("answers 404 for a dispute that isn't in this store", async () => {
    const { d } = await openDispute();
    const other = await makeStore({ domain: "other.myshopify.com" });
    const thrown = await detailLoader(other, d.id).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(404);
    const missing = await detailLoader(other, "nope").catch((e: unknown) => e);
    expect((missing as Response).status).toBe(404);
  });

  it("refuses an evidence field far past any real length without storing a version", async () => {
    const { ctx, d } = await openDispute();
    const before = await prisma.evidenceDraft.count({ where: { disputeId: d.id } });
    expect(await detailAction(ctx, d.id, post({ intent: "save", uncategorizedText: "x".repeat(20_001) }))).toMatchObject({
      ok: false,
      error: expect.stringContaining("Rebuttal letter is too long"),
    });
    expect(await prisma.evidenceDraft.count({ where: { disputeId: d.id } })).toBe(before);
    expect(await detailAction(ctx, d.id, post({ intent: "save", uncategorizedText: "x".repeat(6000) }))).toMatchObject({ ok: true });
  });

  it("rejects an unknown intent", async () => {
    const { ctx, d } = await openDispute();
    expect(await detailAction(ctx, d.id, post({ intent: "delete_everything" }))).toMatchObject({ ok: false, error: "Unknown action." });
  });
});

describe("settings", () => {
  const settingsPost = (fields: Record<string, string>) => post(fields);

  it("doesn't treat an unknown intent as a save of an empty form", async () => {
    const ctx = await makeStore();
    expect(await settingsAction(ctx, settingsPost({ intent: "reload_policiez" }))).toMatchObject({ ok: false, error: "Unknown action." });
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
    expect(shop.supportEmail).toBe("help@junipertrail.example.com");
    expect(shop.minFightAmountCents).toBe(2000);
  });

  it("'Reload from my store' returns the published policies without touching the saved ones", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { refundPolicy: "Our shorter refund text." } });
    const r = await settingsAction(ctx, settingsPost({ intent: "reload_policies" }));
    expect(r).toMatchObject({ ok: true, policies: { refundPolicy: expect.any(String) } });
    expect("policies" in r && r.policies.refundPolicy).not.toBe("Our shorter refund text.");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).refundPolicy).toBe("Our shorter refund text.");

    // Shopify failing must not wipe them either.
    ctx.admin.graphql = async () => {
      throw new Error("Throttled");
    };
    expect(await settingsAction(ctx, settingsPost({ intent: "reload_policies" }))).toMatchObject({ ok: false });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).refundPolicy).toBe("Our shorter refund text.");
  });

  it("rejects bad amounts, overlong addresses and oversized policies", async () => {
    const ctx = await makeStore();
    const save = (f: Record<string, string>) => settingsAction(ctx, settingsPost({ intent: "save", ...f }));
    for (const minFightAmount of ["-1", "abc", "1e9", "Infinity"]) {
      expect(await save({ minFightAmount })).toMatchObject({ ok: false });
    }
    expect(await save({ supportEmail: `${"a".repeat(250)}@example.com` })).toMatchObject({ ok: false });
    expect(await save({ refundPolicy: "x".repeat(100_001) })).toMatchObject({ ok: false, error: expect.stringContaining("too long") });
    expect(await save({ minFightAmount: "12.345", supportEmail: "care@example.com" })).toMatchObject({ ok: true });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).minFightAmountCents).toBe(1235);
  });

  it("never sends a test email from the shared demo store", async () => {
    const ctx = await makeStore();
    const sent: string[] = [];
    setEmailTransport(async (m) => {
      sent.push(m.to);
      return { sent: true };
    });
    try {
      const r = await settingsAction({ ...ctx, isDemo: true, shop: { ...ctx.shop, alertEmail: "victim@example.com" } }, settingsPost({ intent: "test_email" }));
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining("demo") });
      expect(sent).toEqual([]);
    } finally {
      setEmailTransport(null);
    }
  });
});
