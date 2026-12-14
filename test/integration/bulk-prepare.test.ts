// Bulk triage on the inbox: "Prepare all" queues one dispute.prepare job per
// open dispute without a draft (within the plan's packs), and "Accept small
// ones" marks weak, under-minimum disputes as accepted locally.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { periodKey } from "../../app/lib/billing/plans";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { buildPack } from "../../app/lib/disputes/pack.server";
import { prepareClaimName } from "../../app/lib/disputes/prepare.server";
import { detailAction, inboxAction, inboxLoader } from "../../app/lib/handlers.server";
import { acquireLease } from "../../app/lib/job-lock.server";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { DISPUTE_PREPARE, queuePrepareAll, RESERVE_MS, runDisputePrepare } from "../../app/lib/jobs/dispute-jobs.server";
import { enqueueJob } from "../../app/lib/jobs/queue.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import type { StoreContext } from "../../app/lib/context.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);
afterEach(() => setAdminProvider(null));

const post = (fields: Record<string, string>) =>
  new Request("http://app.test/x", { method: "POST", body: new URLSearchParams(fields) });
const gid = (n: number) => `gid://shopify/ShopifyPaymentsDispute/${n}`;
// The fixture's open disputes, nearest deadline first.
const OPEN_BY_DEADLINE = [908, 902, 907, 904, 901, 905, 903, 906];
const HOUR = 3600_000;

async function store(opts: Parameters<typeof makeStore>[0] = {}) {
  const ctx = await makeStore(opts);
  await syncDisputes(ctx);
  return ctx;
}

/** Lets the background worker reach these stores' mock Admin APIs. */
function serve(...ctxs: StoreContext[]) {
  setAdminProvider(async (shop) => ctxs.find((c) => c.shop.id === shop.id)?.admin ?? null);
}

const disputeOf = (shopId: string, n: number) => prisma.dispute.findFirstOrThrow({ where: { shopId, shopifyId: gid(n) } });
const packsThisMonth = async (shopId: string) =>
  (await prisma.usageCounter.findUnique({ where: { shopId_period: { shopId, period: periodKey(new Date()) } } }))?.packs ?? 0;
const draftCount = (disputeId: string) => prisma.evidenceDraft.count({ where: { disputeId } });
const draftsOfShop = (shopId: string) => prisma.evidenceDraft.count({ where: { dispute: { shopId } } });
const prepareJobs = (shopId: string) =>
  prisma.job.findMany({ where: { shopId, kind: DISPUTE_PREPARE }, orderBy: [{ runAfter: "asc" }, { createdAt: "asc" }] });
const jobDisputeIds = async (shopId: string) => (await prepareJobs(shopId)).map((j) => (JSON.parse(j.payload) as { disputeId: string }).disputeId);
const inbox = (ctx: StoreContext) => inboxLoader(ctx, new Request("http://app.test/app"));

describe("Prepare all", () => {
  it("jobs the request runs itself are left alone by the background loop until it has had its turn", async () => {
    const ctx = await store({ plan: "growth" });
    serve(ctx);
    const now = new Date();
    const { jobs } = await queuePrepareAll(ctx, now, { inRequest: true });
    expect(jobs.length).toBeGreaterThan(0);
    // The background loop polling at the same moment claims none of them...
    expect(await runJobsOnce({ now: () => now })).toMatchObject({ ran: 0 });
    // ...while the request claims one by id straight away.
    expect(await runJobsOnce({ id: jobs[0].id, reserved: true, now: () => now })).toMatchObject({ ran: 1, done: 1 });
    // Jobs a request queued but never ran are the loop's once the reservation ends.
    expect(await runJobsOnce({ now: () => new Date(now.getTime() + RESERVE_MS) })).toMatchObject({ ran: jobs.length - 1 });
  });


  it("queues one job per open dispute without a draft, nearest deadline first, and each runs once", async () => {
    const ctx = await store({ plan: "growth" });
    serve(ctx);
    // One already has a draft, one is closed: neither is queued.
    const drafted = await disputeOf(ctx.shop.id, 905);
    await detailAction(ctx, drafted.id, post({ intent: "prepare" }));
    const ids = await Promise.all(OPEN_BY_DEADLINE.filter((n) => n !== 905).map(async (n) => (await disputeOf(ctx.shop.id, n)).id));

    const r = await inboxAction(ctx, post({ intent: "prepare_all" }));
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Preparing 7 responses/) });
    expect(await jobDisputeIds(ctx.shop.id)).toEqual(ids);

    // The inbox shows them as being prepared, and won't offer them again.
    const before = await inbox(ctx);
    expect(new Set(before.bulk.preparingIds)).toEqual(new Set(ids));
    expect(before.bulk.prepareCount).toBe(0);

    // A second click queues nothing more.
    expect(await inboxAction(ctx, post({ intent: "prepare_all" }))).toMatchObject({ ok: true });
    expect(await prepareJobs(ctx.shop.id)).toHaveLength(7);

    expect(await runJobsOnce()).toMatchObject({ ran: 7, done: 7 });
    for (const id of [...ids, drafted.id]) expect(await draftCount(id)).toBe(1);
    expect(await packsThisMonth(ctx.shop.id)).toBe(8);
    expect((await inbox(ctx)).bulk.preparingIds).toEqual([]);

    // Running again (or clicking again) changes nothing.
    expect(await inboxAction(ctx, post({ intent: "prepare_all" }))).toMatchObject({ ok: true, message: expect.stringMatching(/already has a response/) });
    expect(await runJobsOnce()).toMatchObject({ ran: 0 });
    expect(await draftsOfShop(ctx.shop.id)).toBe(8);
  });

  it("a click on the card and the bulk job at once: one draft and one pack charge", async () => {
    const ctx = await store({ plan: "growth" });
    serve(ctx);
    const d = await disputeOf(ctx.shop.id, 908);
    await inboxAction(ctx, post({ intent: "prepare_all" }));
    const [click] = await Promise.all([detailAction(ctx, d.id, post({ intent: "prepare" })), runJobsOnce()]);
    expect(click).toBeDefined();
    // Whichever lost the claim retries later and finds the draft.
    await runJobsOnce({ now: () => new Date(Date.now() + HOUR) });
    expect(await draftCount(d.id)).toBe(1);
    expect(await packsThisMonth(ctx.shop.id)).toBe(OPEN_BY_DEADLINE.length);
    expect(await draftsOfShop(ctx.shop.id)).toBe(OPEN_BY_DEADLINE.length);
  });

  it("a job that finds the card's claim taken retries, then keeps the card's draft", async () => {
    const ctx = await store({ plan: "growth" });
    serve(ctx);
    const d = await disputeOf(ctx.shop.id, 908);
    await enqueueJob({ kind: DISPUTE_PREPARE, shopId: ctx.shop.id, payload: { disputeId: d.id } });
    const held = await acquireLease(prepareClaimName(d.id), { ttlMs: 60_000 });
    expect(await runJobsOnce()).toMatchObject({ ran: 1, retry: 1 });
    expect(await draftCount(d.id)).toBe(0);
    await held!.release();

    expect(await detailAction(ctx, d.id, post({ intent: "prepare" }))).toMatchObject({ ok: true });
    expect(await runJobsOnce({ now: () => new Date(Date.now() + HOUR) })).toMatchObject({ ran: 1, done: 1 });
    expect(await draftCount(d.id)).toBe(1);
    expect(await packsThisMonth(ctx.shop.id)).toBe(1);
  });

  it("on Free stops at the packs left and says how many more need Growth", async () => {
    const ctx = await store({ plan: "free" });
    serve(ctx);
    // One pack used on a dispute that's already built (it costs nothing more),
    // and one dispute the merchant chose to accept (not prepared).
    const built = await disputeOf(ctx.shop.id, 906);
    await buildPack(ctx, built.id);
    const accepted = await disputeOf(ctx.shop.id, 903);
    await prisma.dispute.update({ where: { id: accepted.id }, data: { decision: "ACCEPT" } });

    // The bar counts what the packs cover, not every open dispute.
    expect((await inbox(ctx)).bulk).toMatchObject({ prepareCount: 3, needUpgrade: 4, nextPlan: "Growth" });

    const r = await inboxAction(ctx, post({ intent: "prepare_all" }));
    // Partly done is a success; the rest needing Growth is said, not shown as a failure.
    expect(r).toEqual({ ok: true, message: "Preparing 3 responses. 4 more need Growth: this month's evidence packs ran out." });
    // The two packs left go to the nearest deadlines; the built one rides along.
    const expected = await Promise.all([908, 902, 906].map(async (n) => (await disputeOf(ctx.shop.id, n)).id));
    expect(await jobDisputeIds(ctx.shop.id)).toEqual(expected);

    await runJobsOnce();
    expect(await packsThisMonth(ctx.shop.id)).toBe(3);
    expect(await prisma.job.count({ where: { shopId: ctx.shop.id, status: "failed" } })).toBe(0);
  });

  it("on Free: one more click before the jobs run doesn't spend the same packs twice; with none left it says so", async () => {
    const ctx = await store({ plan: "free" });
    const accepted = await disputeOf(ctx.shop.id, 906);
    await prisma.dispute.update({ where: { id: accepted.id }, data: { decision: "ACCEPT" } });
    const r = await inboxAction(ctx, post({ intent: "prepare_all" }));
    expect(r).toEqual({ ok: true, message: "Preparing 3 responses. 4 more need Growth: this month's evidence packs ran out." });
    // Packs that queued jobs will use are spoken for.
    expect((await inbox(ctx)).bulk).toMatchObject({ prepareCount: 0, needUpgrade: 4 });
    const first3 = await Promise.all([908, 902, 907].map(async (n) => (await disputeOf(ctx.shop.id, n)).id));
    expect(await jobDisputeIds(ctx.shop.id)).toEqual(first3);

    // Clicking again before they run doesn't count the same packs twice.
    expect(await inboxAction(ctx, post({ intent: "prepare_all" }))).toMatchObject({ ok: false, code: "plan_limit" });
    expect(await prepareJobs(ctx.shop.id)).toHaveLength(3);

    const spent = await store({ plan: "free", domain: "spent.myshopify.com" });
    await prisma.usageCounter.create({ data: { shopId: spent.shop.id, period: periodKey(new Date()), packs: 3 } });
    expect(await inboxAction(spent, post({ intent: "prepare_all" }))).toEqual({
      ok: false,
      code: "plan_limit",
      error: "This month's evidence packs are used up. 8 need Growth.",
    });
    expect(await prepareJobs(spent.shop.id)).toHaveLength(0);
  });

  it("a background prepare that gave up shows on its row with the reason, until it's prepared", async () => {
    const ctx = await store({ plan: "growth" });
    const [noOrder, flaky, other] = await Promise.all([908, 902, 907].map((n) => disputeOf(ctx.shop.id, n)));
    const failed = (disputeId: string, lastError: string) =>
      prisma.job.create({ data: { shopId: ctx.shop.id, kind: DISPUTE_PREPARE, payload: JSON.stringify({ disputeId }), status: "failed", lastError } });
    await failed(noOrder.id, "PermanentJobError: Shopify didn't link this dispute to an order, so there's nothing to build a pack from.");
    await failed(flaky.id, "Error: GraphQL request failed: 502 Bad Gateway");
    await failed(other.id, "Error: throttled");
    await enqueueJob({ kind: DISPUTE_PREPARE, shopId: ctx.shop.id, payload: { disputeId: other.id } }); // tried again: preparing, not failed

    const { bulk } = await inbox(ctx);
    expect(new Map(bulk.failed.map((f) => [f.disputeId, f.reason]))).toEqual(
      new Map([
        [noOrder.id, "Shopify didn't link this dispute to an order, so there's nothing to build a pack from."],
        [flaky.id, "StorePilot couldn't get the order from Shopify. Open the dispute and press Prepare response to try again."],
      ]),
    );
    // Prepared since (a draft exists): no longer reported.
    expect(await detailAction(ctx, flaky.id, post({ intent: "prepare" }))).toMatchObject({ ok: true });
    expect((await inbox(ctx)).bulk.failed.map((f) => f.disputeId)).toEqual([noOrder.id]);
  });

  it("only touches this shop's disputes", async () => {
    const a = await store({ plan: "growth", domain: "a.myshopify.com" });
    const b = await store({ plan: "growth", domain: "b.myshopify.com" });
    serve(a, b);
    await inboxAction(a, post({ intent: "prepare_all" }));
    expect(await prisma.job.count({ where: { shopId: b.shop.id } })).toBe(0);
    await runJobsOnce();
    expect(await draftsOfShop(a.shop.id)).toBe(OPEN_BY_DEADLINE.length);
    expect(await draftsOfShop(b.shop.id)).toBe(0);
    expect(await packsThisMonth(b.shop.id)).toBe(0);

    // A job naming another shop's dispute fails without touching it.
    const other = await disputeOf(b.shop.id, 908);
    await enqueueJob({ kind: DISPUTE_PREPARE, shopId: a.shop.id, payload: { disputeId: other.id } });
    expect(await runJobsOnce()).toMatchObject({ ran: 1, failed: 1 });
    expect(await draftCount(other.id)).toBe(0);

    // A handler given one shop's context refuses another shop's job.
    const { job } = await enqueueJob({ kind: DISPUTE_PREPARE, shopId: a.shop.id, payload: { disputeId: other.id }, dedupeKey: "x" });
    await expect(
      runDisputePrepare({ job, payload: { disputeId: other.id }, lastAttempt: false, heartbeat: async () => true }, { ctx: b }),
    ).rejects.toThrow(/another shop/);
    expect(await draftCount(other.id)).toBe(0);
  });

  it("runs at once in the demo, so the drafts are there when the page reloads", async () => {
    const base = await store({ plan: "growth" });
    const shop = await prisma.shop.update({ where: { id: base.shop.id }, data: { isDemo: true } });
    const ctx = { ...base, shop, isDemo: true };
    const r = await inboxAction(ctx, post({ intent: "prepare_all" }));
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Prepared 8 responses/) });
    expect(await draftsOfShop(ctx.shop.id)).toBe(OPEN_BY_DEADLINE.length);
    expect(await prisma.job.count({ where: { shopId: ctx.shop.id, status: { not: "done" } } })).toBe(0);
    expect((await inbox(ctx)).bulk).toMatchObject({ preparingIds: [], prepareCount: 0 });
  });
});

describe("Accept small ones", () => {
  it("marks only open, accept-recommended disputes under the minimum, in this shop, without calling Shopify", async () => {
    const ctx = await store({ plan: "growth", domain: "a.myshopify.com", minFightAmountCents: 2000 });
    const other = await store({ plan: "growth", domain: "b.myshopify.com", minFightAmountCents: 2000 });
    const set = async (c: StoreContext, n: number, data: Parameters<typeof prisma.dispute.update>[0]["data"]) => {
      const d = await disputeOf(c.shop.id, n);
      await prisma.dispute.update({ where: { id: d.id }, data });
      return d.id;
    };
    const small = await set(ctx, 901, { recommendation: "ACCEPT", amountCents: 1500 });
    const small2 = await set(ctx, 902, { recommendation: "ACCEPT", amountCents: 1999 });
    const atMinimum = await set(ctx, 903, { recommendation: "ACCEPT", amountCents: 2000 });
    const fight = await set(ctx, 904, { recommendation: "FIGHT", amountCents: 1000 });
    const chosenFight = await set(ctx, 905, { recommendation: "ACCEPT", amountCents: 1000, decision: "FIGHT" });
    const submitted = await set(ctx, 906, { recommendation: "ACCEPT", amountCents: 1000, status: "UNDER_REVIEW" });
    const euro = await set(ctx, 907, { recommendation: "ACCEPT", amountCents: 1000, currencyCode: "EUR" });
    const late = await set(ctx, 908, { recommendation: "ACCEPT", amountCents: 1000, evidenceDueBy: new Date(Date.now() - HOUR) });
    const otherShop = await set(other, 901, { recommendation: "ACCEPT", amountCents: 1000 });

    expect((await inbox(ctx)).bulk.acceptSmallCount).toBe(2);
    const callsBefore = ctx.admin.calls.length;
    const r = await inboxAction(ctx, post({ intent: "accept_small" }));
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Marked 2 small disputes as accepted/) });
    expect(ctx.admin.calls.length).toBe(callsBefore);

    const decision = async (id: string) => (await prisma.dispute.findUniqueOrThrow({ where: { id } })).decision;
    expect(await decision(small)).toBe("ACCEPT");
    expect(await decision(small2)).toBe("ACCEPT");
    for (const id of [atMinimum, fight, submitted, euro, late, otherShop]) expect(await decision(id)).toBeNull();
    expect(await decision(chosenFight)).toBe("FIGHT");
    expect(await prisma.activity.count({ where: { shopId: ctx.shop.id, kind: "decided" } })).toBe(2);
    expect(await prisma.activity.count({ where: { shopId: other.shop.id, kind: "decided" } })).toBe(0);

    expect(await inboxAction(ctx, post({ intent: "accept_small" }))).toMatchObject({ ok: true, message: expect.stringMatching(/No small/) });
    expect((await inbox(ctx)).bulk.acceptSmallCount).toBe(0);
  });
});
