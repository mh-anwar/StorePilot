// The disputes webhook answers fast and queues the slow part; the job does it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispute } from "../../app/lib/shopify/normalize";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

vi.mock("../../app/shopify.server", () => ({
  shopifyConfigured: false,
  authenticate: {
    webhook: vi.fn(async (request: Request) => ({
      shop: request.headers.get("X-Shopify-Shop-Domain")!,
      topic: request.headers.get("X-Shopify-Topic")!,
      webhookId: request.headers.get("X-Shopify-Webhook-Id") ?? "",
      payload: await request.json(),
      admin: {},
      apiVersion: "2026-10",
    })),
  },
}));

vi.mock("../../app/lib/disputes/pack.server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../app/lib/disputes/pack.server")>();
  return { ...mod, buildPack: vi.fn(mod.buildPack), draftEvidence: vi.fn(mod.draftEvidence) };
});

const { action } = await import("../../app/routes/webhooks.disputes");
const pack = await import("../../app/lib/disputes/pack.server");

type Ctx = Awaited<ReturnType<typeof makeStore>>;

function deliver(ctx: Ctx, d: RawDispute, opts: { webhookId?: string; topic?: string } = {}) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Shopify-Shop-Domain": ctx.shop.domain,
    "X-Shopify-Topic": opts.topic ?? "disputes/create",
  };
  if (opts.webhookId) headers["X-Shopify-Webhook-Id"] = opts.webhookId;
  const request = new Request("http://app.test/webhooks/disputes", {
    method: "POST",
    headers,
    body: JSON.stringify(webhookPayloadFor(d)),
  });
  return action({ request, params: {}, context: {} } as Parameters<typeof action>[0]);
}

beforeEach(async () => {
  await resetDb();
  vi.mocked(pack.buildPack).mockClear();
  vi.mocked(pack.draftEvidence).mockClear();
});
afterEach(() => {
  setAdminProvider(null);
  delete process.env.JOBS;
});

async function proStoreWithNewDispute(n: number) {
  const ctx = await makeStore({ plan: "pro" });
  const { dispute, order } = incomingDemoDispute(NOW, n);
  ctx.admin.addDispute(dispute, order);
  setAdminProvider(async (shop) => (shop.id === ctx.shop.id ? ctx.admin : null));
  return { ctx, dispute };
}

describe("disputes webhook", () => {
  it("stores the dispute and queues the pack instead of building it in the request", async () => {
    const { ctx, dispute } = await proStoreWithNewDispute(21);
    const res = await deliver(ctx, dispute, { webhookId: "wh-1" });
    expect(res.status).toBe(200);

    // The row is there at once, from the payload alone (no Shopify calls yet).
    const row = await prisma.dispute.findUniqueOrThrow({
      where: { shopId_shopifyId: { shopId: ctx.shop.id, shopifyId: dispute.id } },
    });
    expect(row).toMatchObject({ status: "NEEDS_RESPONSE", evidenceId: null, snapshotAt: null });
    expect(ctx.admin.calls).toHaveLength(0);
    expect(pack.buildPack).not.toHaveBeenCalled();
    expect(pack.draftEvidence).not.toHaveBeenCalled();
    expect(await prisma.evidenceDraft.count()).toBe(0);
    expect(await prisma.activity.count({ where: { kind: "dispute_opened" } })).toBe(1);

    const job = await prisma.job.findFirstOrThrow();
    expect(job).toMatchObject({ kind: "dispute.process", shopId: ctx.shop.id, status: "queued", dedupeKey: "webhook:wh-1" });
    expect(JSON.parse(job.payload)).toEqual({ shopifyId: dispute.id, created: true });

    // The worker does the rest: GraphQL re-read, pack, draft.
    expect(await runJobsOnce()).toMatchObject({ done: 1 });
    expect(pack.buildPack).toHaveBeenCalledTimes(1);
    const after = await prisma.dispute.findUniqueOrThrow({ where: { id: row.id }, include: { drafts: true } });
    expect(after.evidenceId).toBe(dispute.disputeEvidence!.id);
    expect(after.score).not.toBeNull();
    expect(after.drafts).toHaveLength(1);
    expect(await prisma.activity.count({ where: { kind: "dispute_opened" } })).toBe(1);
  });

  it("a redelivered webhook id queues nothing new and drafts once", async () => {
    const { ctx, dispute } = await proStoreWithNewDispute(22);
    expect((await deliver(ctx, dispute, { webhookId: "wh-dup" })).status).toBe(200);
    expect((await deliver(ctx, dispute, { webhookId: "wh-dup" })).status).toBe(200);
    expect(await prisma.job.count()).toBe(1);
    expect(await prisma.dispute.count()).toBe(1);
    await runJobsOnce();
    // Shopify retries after we answered: still deduped against the finished job.
    expect((await deliver(ctx, dispute, { webhookId: "wh-dup" })).status).toBe(200);
    expect(await runJobsOnce()).toMatchObject({ ran: 0 });
    expect(await prisma.evidenceDraft.count()).toBe(1);
  });

  it("the same create from two registrations (two webhook ids) still drafts once", async () => {
    const { ctx, dispute } = await proStoreWithNewDispute(23);
    await Promise.all([deliver(ctx, dispute, { webhookId: "toml-1" }), deliver(ctx, dispute, { webhookId: "api-1" })]);
    expect(await prisma.job.count()).toBe(2);
    expect(await runJobsOnce()).toMatchObject({ done: 2 });
    expect(await prisma.evidenceDraft.count()).toBe(1);
    expect(await prisma.activity.count({ where: { kind: "dispute_opened" } })).toBe(1);
  });

  it("without a webhook id, dedupes on topic, dispute and its state", async () => {
    const { ctx, dispute } = await proStoreWithNewDispute(24);
    await deliver(ctx, dispute);
    await deliver(ctx, dispute);
    expect(await prisma.job.count()).toBe(1);
    // A real change (the bank decided) is a new job.
    ctx.admin.setStatus(dispute.id, "WON");
    await deliver(ctx, ctx.admin.getDispute(dispute.id)!, { topic: "disputes/update" });
    expect(await prisma.job.count()).toBe(2);
  });

  it("retries a failed GraphQL re-read, and falls back to the payload on the last try", async () => {
    const { ctx, dispute } = await proStoreWithNewDispute(25);
    let failures = 0;
    setAdminProvider(async () => ({
      async graphql<T>(query: string, variables?: Record<string, unknown>) {
        if (query.includes("StorePilotDispute(")) {
          failures++;
          throw new Error("Shopify 502");
        }
        return ctx.admin.graphql<T>(query, variables);
      },
    }));
    await deliver(ctx, dispute, { webhookId: "wh-flaky" });
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) await runJobsOnce({ now: () => new Date(t0 + i * 3600_000) });
    const job = await prisma.job.findFirstOrThrow();
    expect(job).toMatchObject({ status: "done", attempts: 5 });
    expect(failures).toBe(5);
    // Last try carried on with the payload's data and still drafted.
    expect(await prisma.evidenceDraft.count()).toBe(1);
  });

  it("does not auto-draft on the free plan, and skips shops uninstalled since", async () => {
    const ctx = await makeStore();
    const { dispute, order } = incomingDemoDispute(NOW, 26);
    ctx.admin.addDispute(dispute, order);
    setAdminProvider(async () => ctx.admin);
    await deliver(ctx, dispute, { webhookId: "free-1" });
    await runJobsOnce();
    expect(pack.buildPack).not.toHaveBeenCalled();
    expect(await prisma.evidenceDraft.count()).toBe(0);
    expect((await prisma.dispute.findFirstOrThrow()).evidenceId).toBe(dispute.disputeEvidence!.id);

    ctx.admin.setStatus(dispute.id, "LOST");
    await deliver(ctx, ctx.admin.getDispute(dispute.id)!, { webhookId: "free-2", topic: "disputes/update" });
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { uninstalledAt: new Date() } });
    const calls = ctx.admin.calls.length;
    expect(await runJobsOnce()).toMatchObject({ done: 1 });
    expect(ctx.admin.calls.length).toBe(calls);
  });

  it("JOBS=inline runs the job before answering", async () => {
    process.env.JOBS = "inline";
    const { ctx, dispute } = await proStoreWithNewDispute(27);
    await deliver(ctx, dispute, { webhookId: "inline-1" });
    expect(pack.buildPack).toHaveBeenCalledTimes(1);
    expect(await prisma.job.findFirstOrThrow()).toMatchObject({ status: "done" });
    expect(await prisma.evidenceDraft.count()).toBe(1);
  });
});
