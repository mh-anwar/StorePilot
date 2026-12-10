// R1 review: "this is a new dispute" must survive a failed first delivery.
//
// The webhook route stores the dispute, then queues dispute.process with
// `created` = "this request inserted the row". If anything fails between the
// two (the job insert hits a locked database, the process is restarted), the
// route answers 500 or nothing and Shopify redelivers. The redelivery finds
// the row already there, so `created` is false, and the Pro auto-draft
// ("packs drafted the moment a dispute arrives") never happens for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispute } from "../../app/lib/shopify/normalize";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

vi.mock("../../app/shopify.server", () => ({
  shopifyConfigured: false,
  authenticate: {
    webhook: vi.fn(async (request: Request) => ({
      shop: request.headers.get("X-Shopify-Shop-Domain")!,
      // The library hands the topic over in this form (DISPUTES_CREATE), not "disputes/create".
      topic: request.headers.get("X-Shopify-Topic")!.toUpperCase().replace(/[/.]/g, "_"),
      webhookId: request.headers.get("X-Shopify-Webhook-Id") ?? "",
      payload: await request.json(),
      admin: {},
    })),
  },
}));

vi.mock("../../app/lib/jobs/queue.server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../app/lib/jobs/queue.server")>();
  return { ...mod, enqueueJob: vi.fn(mod.enqueueJob) };
});

const { action } = await import("../../app/routes/webhooks.disputes");
const queue = await import("../../app/lib/jobs/queue.server");

type Ctx = Awaited<ReturnType<typeof makeStore>>;

function deliver(ctx: Ctx, d: RawDispute, opts: { webhookId: string; topic?: string }) {
  const request = new Request("http://app.test/webhooks/disputes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Shop-Domain": ctx.shop.domain,
      "X-Shopify-Topic": opts.topic ?? "disputes/create",
      "X-Shopify-Webhook-Id": opts.webhookId,
    },
    body: JSON.stringify(webhookPayloadFor(d)),
  });
  return action({ request, params: {}, context: {} } as Parameters<typeof action>[0]);
}

beforeEach(async () => {
  await resetDb();
  vi.mocked(queue.enqueueJob).mockClear();
});
afterEach(() => setAdminProvider(null));

describe("a disputes/create whose first delivery failed half way", () => {
  it("is still auto-drafted on Pro when Shopify redelivers it", async () => {
    const ctx = await makeStore({ plan: "pro" });
    const { dispute, order } = incomingDemoDispute(NOW, 51);
    ctx.admin.addDispute(dispute, order);
    setAdminProvider(async () => ctx.admin);

    // First delivery: the row is stored, then queueing the job fails.
    vi.mocked(queue.enqueueJob).mockRejectedValueOnce(new Error("SQLITE_BUSY: database is locked"));
    expect((await deliver(ctx, dispute, { webhookId: "wh-half" })).status).toBe(500);
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id } })).toBe(1);
    expect(await prisma.job.count()).toBe(0);

    // Shopify retries the same delivery. This time everything works.
    expect((await deliver(ctx, dispute, { webhookId: "wh-half" })).status).toBe(200);
    expect(await prisma.job.count()).toBe(1);
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });

    const row = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id }, include: { drafts: true } });
    expect(row.snapshotAt).not.toBeNull();
    expect(row.drafts).toHaveLength(1);
  });

  it("a disputes/update about a dispute we already had still drafts nothing", async () => {
    const ctx = await makeStore({ plan: "pro" });
    setAdminProvider(async () => ctx.admin);
    await syncDisputes(ctx); // the import never auto-drafts
    const open = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" } });
    const res = await deliver(ctx, ctx.admin.getDispute(open.shopifyId)!, { webhookId: "wh-update", topic: "disputes/update" });
    expect(res.status).toBe(200);
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });
    expect(await prisma.evidenceDraft.count()).toBe(0);
  });

  it("a disputes/create for a dispute the merchant chose to accept is left alone", async () => {
    const ctx = await makeStore({ plan: "pro" });
    const { dispute, order } = incomingDemoDispute(NOW, 52);
    ctx.admin.addDispute(dispute, order);
    setAdminProvider(async () => ctx.admin);
    await syncDisputes(ctx); // a manual sync saw it before the webhook did
    const row = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, shopifyId: dispute.id } });
    await prisma.dispute.update({ where: { id: row.id }, data: { decision: "ACCEPT" } });

    expect((await deliver(ctx, dispute, { webhookId: "wh-late-create" })).status).toBe(200);
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });
    expect(await prisma.evidenceDraft.count({ where: { disputeId: row.id } })).toBe(0);
  });
});
