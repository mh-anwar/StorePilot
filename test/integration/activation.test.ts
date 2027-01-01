// Time to first response: the inbox's "Answer this one first" card, its
// one-click "prepare" (pack + draft), the setup guide's support email
// prefill, the next dispute after a submit, and the review request timing.
import { beforeEach, describe, expect, it } from "vitest";
import { periodKey } from "../../app/lib/billing/plans";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { buildPack } from "../../app/lib/disputes/pack.server";
import { detailAction, detailLoader, inboxAction, inboxLoader, prepareClaimName } from "../../app/lib/handlers.server";
import { acquireLease } from "../../app/lib/job-lock.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const post = (fields: Record<string, string>) =>
  new Request("http://app.test/x", { method: "POST", body: new URLSearchParams(fields) });
const inbox = (ctx: Parameters<typeof inboxLoader>[0], query = "") => inboxLoader(ctx, new Request(`http://app.test/app${query}`));
const gid = (n: number) => `gid://shopify/ShopifyPaymentsDispute/${n}`;

async function store(opts: Parameters<typeof makeStore>[0] = {}) {
  const ctx = await makeStore(opts);
  await syncDisputes(ctx);
  return ctx;
}

async function disputeOf(shopId: string, n: number) {
  return prisma.dispute.findFirstOrThrow({ where: { shopId, shopifyId: gid(n) } });
}

const packsThisMonth = async (shopId: string) =>
  (await prisma.usageCounter.findUnique({ where: { shopId_period: { shopId, period: periodKey(new Date()) } } }))?.packs ?? 0;
const draftCount = (disputeId: string) => prisma.evidenceDraft.count({ where: { disputeId } });

describe("Answer this one first", () => {
  it("picks the open dispute with the nearest deadline", async () => {
    const ctx = await store();
    const data = await inbox(ctx);
    // Fixture 908 is due in 1 day, the soonest of the open ones.
    const expected = await disputeOf(ctx.shop.id, 908);
    expect(data.firstDispute).toMatchObject({
      id: expected.id,
      orderName: expected.orderName,
      hasOrder: true,
      packBuilt: false,
      hasDraft: false,
      score: null,
    });
    expect(data.firstDispute?.hoursLeft).toBeGreaterThan(0);
    expect(data.setup.firstDispute).toEqual({ id: expected.id, orderName: expected.orderName });
  });

  it("skips disputes the merchant chose to accept, and is null when nothing is answerable", async () => {
    const ctx = await store();
    const first = await disputeOf(ctx.shop.id, 908);
    await prisma.dispute.update({ where: { id: first.id }, data: { decision: "ACCEPT" } });
    expect((await inbox(ctx)).firstDispute?.id).toBe((await disputeOf(ctx.shop.id, 902)).id);

    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" }, data: { decision: "ACCEPT" } });
    expect((await inbox(ctx)).firstDispute).toBeNull();
  });

  it("only looks at this store's disputes", async () => {
    const ctx = await store();
    const other = await makeStore({ domain: "other.myshopify.com" });
    expect((await inbox(other)).firstDispute).toBeNull();
    expect((await inbox(ctx)).firstDispute).not.toBeNull();
  });
});

describe("prepare: pack and draft in one action", () => {
  it("builds the pack and drafts once, charging one pack", async () => {
    const ctx = await store();
    const d = await disputeOf(ctx.shop.id, 908);
    expect(await packsThisMonth(ctx.shop.id)).toBe(0);

    const r = await detailAction(ctx, d.id, post({ intent: "prepare" }));
    expect(r).toMatchObject({ ok: true });
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
    expect(await draftCount(d.id)).toBe(1);
    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.snapshotAt).not.toBeNull();
    expect(row.score).not.toBeNull();

    // A second click (or a stale card) keeps the draft and charges nothing.
    const again = await detailAction(ctx, d.id, post({ intent: "prepare" }));
    expect(again).toMatchObject({ ok: true });
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
    expect(await draftCount(d.id)).toBe(1);

    const card = (await inbox(ctx)).firstDispute;
    expect(card).toMatchObject({ id: d.id, packBuilt: true, hasDraft: true });
    expect(card?.recommendation).toBeTruthy();
  });

  it("doesn't charge again when the pack already exists", async () => {
    const ctx = await store();
    const d = await disputeOf(ctx.shop.id, 902);
    await buildPack(ctx, d.id);
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
    expect(await detailAction(ctx, d.id, post({ intent: "prepare" }))).toMatchObject({ ok: true });
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
    expect(await draftCount(d.id)).toBe(1);
  });

  it("writes one draft when two prepares race", async () => {
    const ctx = await store();
    const d = await disputeOf(ctx.shop.id, 908);
    const results = await Promise.all([
      detailAction(ctx, d.id, post({ intent: "prepare" })),
      detailAction(ctx, d.id, post({ intent: "prepare" })),
    ]);
    expect(results.some((r) => r.ok)).toBe(true);
    expect(await draftCount(d.id)).toBe(1);
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
  });

  it("is refused while another prepare holds the claim", async () => {
    const ctx = await store();
    const d = await disputeOf(ctx.shop.id, 908);
    const held = await acquireLease(prepareClaimName(d.id), { ttlMs: 60_000 });
    expect(held).not.toBeNull();
    const r = await detailAction(ctx, d.id, post({ intent: "prepare" }));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/already preparing/) });
    expect(await draftCount(d.id)).toBe(0);
    await held!.release();
  });

  it("returns plan_limit on Free when this month's packs are used up, and writes nothing", async () => {
    const ctx = await store({ plan: "free" });
    await prisma.usageCounter.create({ data: { shopId: ctx.shop.id, period: periodKey(new Date()), packs: 3 } });
    const d = await disputeOf(ctx.shop.id, 908);
    const r = await detailAction(ctx, d.id, post({ intent: "prepare" }));
    expect(r).toMatchObject({ ok: false, code: "plan_limit" });
    expect(await draftCount(d.id)).toBe(0);
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } })).snapshotAt).toBeNull();
    expect(await packsThisMonth(ctx.shop.id)).toBe(3);
  });

  it("refuses a locked dispute: submitted, or past its deadline", async () => {
    const ctx = await store();
    const sent = await disputeOf(ctx.shop.id, 908);
    await prisma.dispute.update({ where: { id: sent.id }, data: { evidenceSentOn: new Date() } });
    expect(await detailAction(ctx, sent.id, post({ intent: "prepare" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/already submitted/),
    });

    const late = await disputeOf(ctx.shop.id, 902);
    await prisma.dispute.update({ where: { id: late.id }, data: { evidenceDueBy: new Date(Date.now() - 3_600_000) } });
    expect(await detailAction(ctx, late.id, post({ intent: "prepare" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/deadline has passed/),
    });
    expect(await draftCount(sent.id)).toBe(0);
    expect(await draftCount(late.id)).toBe(0);
    expect(await packsThisMonth(ctx.shop.id)).toBe(0);
  });

  it("can't prepare another store's dispute", async () => {
    const ctx = await store();
    const other = await makeStore({ domain: "other.myshopify.com", plan: "pro" });
    const d = await disputeOf(ctx.shop.id, 908);
    const r = await detailAction(other, d.id, post({ intent: "prepare" }));
    expect(r).toMatchObject({ ok: false });
    expect(await draftCount(d.id)).toBe(0);
    expect(await packsThisMonth(ctx.shop.id)).toBe(0);
    expect(await packsThisMonth(other.shop.id)).toBe(0);
  });
});

describe("after a submit: the next dispute", () => {
  it("points the dispute page at the next most urgent open dispute, never itself", async () => {
    const ctx = await store();
    const first = await disputeOf(ctx.shop.id, 908);
    const second = await disputeOf(ctx.shop.id, 902);
    expect((await detailLoader(ctx, first.id)).nextOpenDisputeId).toBe(second.id);
    expect((await detailLoader(ctx, second.id)).nextOpenDisputeId).toBe(first.id);

    await prisma.dispute.updateMany({
      where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", id: { not: first.id } },
      data: { decision: "ACCEPT" },
    });
    const only = await detailLoader(ctx, first.id);
    expect(only.nextOpenDisputeId).toBeNull();
    expect(only.nextOpenDisputeOrder).toBeNull();
  });

  it("marks the setup guide's answer step done and lets the full flow reach submit", async () => {
    const ctx = await store();
    const d = await disputeOf(ctx.shop.id, 908);
    expect((await inbox(ctx)).setup.submittedCount).toBe(0);
    expect(await detailAction(ctx, d.id, post({ intent: "prepare" }))).toMatchObject({ ok: true });
    const draft = await prisma.evidenceDraft.findFirstOrThrow({ where: { disputeId: d.id } });
    const fields = JSON.parse(draft.fields) as Record<string, unknown>;
    const submit = await detailAction(
      ctx,
      d.id,
      post({ intent: "submit", uncategorizedText: String(fields.uncategorizedText ?? "Letter") }),
    );
    expect(submit).toMatchObject({ ok: true });
    const data = await inbox(ctx);
    expect(data.setup.submittedCount).toBe(1);
    expect(data.firstDispute?.id).not.toBe(d.id);
    const detail = await detailLoader(ctx, d.id);
    expect(detail.drafts.find((v) => v.submittedAt)?.version).toBeGreaterThan(0);
  });
});

describe("use the shop's email as the support email", () => {
  it("sets it from the shop record when none is set, per shop", async () => {
    const ctx = await makeStore();
    const other = await makeStore({ domain: "other.myshopify.com" });
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { supportEmail: null, email: "owner@juniper.example.com" } });
    ctx.shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });

    const r = await inboxAction(ctx, post({ intent: "use_shop_email", email: "attacker@evil.example" }));
    expect(r).toMatchObject({ ok: true });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).supportEmail).toBe("owner@juniper.example.com");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: other.shop.id } })).supportEmail).toBe(
      "help@junipertrail.example.com",
    );
  });

  it("never replaces a support email already set", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@juniper.example.com" } });
    ctx.shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
    expect(await inboxAction(ctx, post({ intent: "use_shop_email" }))).toMatchObject({ ok: true });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).supportEmail).toBe("help@junipertrail.example.com");
  });

  it("refuses when the shop's email is missing or not an address", async () => {
    const ctx = await makeStore();
    for (const email of [null, "nope"]) {
      await prisma.shop.update({ where: { id: ctx.shop.id }, data: { supportEmail: null, email } });
      ctx.shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
      expect(await inboxAction(ctx, post({ intent: "use_shop_email" }))).toMatchObject({ ok: false });
      expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).supportEmail).toBeNull();
    }
  });

  it("is offered by the setup guide data", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { supportEmail: null, email: "owner@juniper.example.com" } });
    ctx.shop = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
    expect((await inbox(ctx)).setup).toMatchObject({ supportEmail: null, shopEmail: "owner@juniper.example.com" });
  });
});

describe("review request timing", () => {
  async function submittedOn(ctx: Awaited<ReturnType<typeof store>>, n: number) {
    const d = await disputeOf(ctx.shop.id, n);
    await prisma.evidenceDraft.create({
      data: { disputeId: d.id, version: 1, source: "TEMPLATE", fields: "{}", submittedAt: new Date() },
    });
  }

  it("asks after the second submitted response even with nothing won", async () => {
    const ctx = await store();
    // An imported win alone should never trigger a review request.
    expect((await inbox(ctx)).askForReview).toBe(false);
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id, status: "WON" }, data: { status: "LOST" } });
    expect((await inbox(ctx)).askForReview).toBe(false);
    await submittedOn(ctx, 908);
    expect((await inbox(ctx)).askForReview).toBe(false);
    await submittedOn(ctx, 902);
    expect((await inbox(ctx)).askForReview).toBe(true);
    expect(await inboxAction(ctx, post({ intent: "review_requested" }))).toMatchObject({ ok: true });
    expect((await inbox(ctx)).askForReview).toBe(false);
  });

  it("counts only this store's submissions", async () => {
    const ctx = await store();
    const other = await makeStore({ domain: "other.myshopify.com" });
    await submittedOn(ctx, 908);
    await submittedOn(ctx, 902);
    expect((await inbox(other)).setup.submittedCount).toBe(0);
    expect((await inbox(other)).askForReview).toBe(false);
  });
});
