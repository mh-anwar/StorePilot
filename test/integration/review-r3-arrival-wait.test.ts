// Review R3: the webhook stores a new dispute from the bare payload (no order
// name, no pack) and a dispute.process job fills in the rest. An hourly email
// run landing in between used to send "Chargeback on an order" / "- No order:"
// and record the arrival stage, so no better email followed. The first email
// now waits for the job, one run at most, and never on the dispute's last day.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ARRIVAL_WAIT_MS, WEBHOOK_JOB_KIND, runDeadlineAlerts } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { acceptDisputeWebhook } from "../../app/lib/disputes/sync.server";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { DISPUTE_PROCESS, queueDisputeProcess } from "../../app/lib/jobs/dispute-jobs.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

beforeAll(() => {
  process.env.SHOPIFY_API_KEY = "test-client-id";
});
afterAll(() => {
  delete process.env.SHOPIFY_API_KEY;
});

let outbox: EmailMessage[] = [];
beforeEach(async () => {
  await resetDb();
  outbox = [];
  setEmailTransport(async (m) => {
    outbox.push(m);
    return { sent: true };
  });
});
afterEach(() => {
  setEmailTransport(null);
  setAdminProvider(null);
});

const HOUR = 3_600_000;
const row = (id: string) => prisma.dispute.findUniqueOrThrow({ where: { id } });

/** A disputes/create webhook was accepted: the row is stored from the payload and its job is queued, not yet run. */
async function arrive(plan: string, n: number, opts: { dueInHours?: number; queue?: boolean } = {}) {
  const ctx = await makeStore({ plan });
  ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com" } });
  const { dispute, order } = incomingDemoDispute(NOW, n);
  if (opts.dueInHours) dispute.evidenceDueBy = new Date(NOW.getTime() + opts.dueInHours * HOUR).toISOString();
  ctx.admin.addDispute(dispute, order);
  setAdminProvider(async (shop) => (shop.id === ctx.shop.id ? ctx.admin : null));
  const stored = await acceptDisputeWebhook({ shop: ctx.shop }, webhookPayloadFor(dispute));
  if (opts.queue !== false) {
    await queueDisputeProcess(ctx.shop, { shopifyId: stored.row.shopifyId, created: stored.created }, `webhook:r3-${n}`);
  }
  return { ctx, id: stored.row.id, orderName: order.name };
}

describe("arrival email and the webhook job", () => {
  it("uses the same job kind as the job queue", () => {
    expect(WEBHOOK_JOB_KIND).toBe(DISPUTE_PROCESS);
  });

  it("waits while the job is queued, then names the order", async () => {
    const { id, orderName } = await arrive("growth", 31);
    expect((await row(id)).orderName).toBeNull();

    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, disputes: 0, waiting: 1 });
    expect(outbox).toHaveLength(0);
    // Not recorded: the email is still owed.
    expect((await row(id)).alertStage).toBeNull();

    expect(await runJobsOnce()).toMatchObject({ done: 1 });
    const r = await runDeadlineAlerts(NOW);
    expect(r).toMatchObject({ emails: 1, disputes: 1 });
    expect(r.waiting).toBeUndefined();
    expect(outbox[0].subject).toContain(`Chargeback on ${orderName} due in`);
    expect(outbox[0].subject).not.toContain("an order");
    expect(outbox[0].text).not.toContain("No order");
    expect((await row(id)).alertStage).toBe(99);
  });

  it("Pro: the email that follows the job says the pack and draft are waiting", async () => {
    const { id } = await arrive("pro", 32);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, waiting: 1 });
    await runJobsOnce();
    expect(await prisma.evidenceDraft.count({ where: { disputeId: id } })).toBe(1);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1 });
    expect(outbox[0].text).toContain("The evidence pack and a draft are waiting in StorePilot.");
  });

  it("also waits when the job row is gone but the order name hasn't been read yet", async () => {
    const { id } = await arrive("free", 33, { queue: false });
    expect(await prisma.job.count()).toBe(0);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, waiting: 1 });
    expect((await row(id)).alertStage).toBeNull();
  });

  it("never holds back a dispute on its last day", async () => {
    await arrive("free", 34, { dueInHours: 10 });
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1, disputes: 1 });
    expect(outbox[0].subject).toContain("due within 24 hours");
  });

  it("stops waiting after ARRIVAL_WAIT_MS, so a stuck job can't hold the email for good", async () => {
    const { id } = await arrive("growth", 35);
    const later = new Date(Date.now() + ARRIVAL_WAIT_MS + 60_000);
    expect(await runDeadlineAlerts(later)).toMatchObject({ emails: 1, disputes: 1 });
    expect((await row(id)).alertStage).toBe(99);
  });

  it("only the first email waits: a reminder goes out while an update job is queued", async () => {
    const { id } = await arrive("growth", 36, { dueInHours: 5 * 24 });
    await prisma.dispute.update({ where: { id }, data: { alertStage: 99, orderName: "#1061" } });
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1, disputes: 1 });
    expect(outbox[0].subject).toBe("Chargeback on #1061 due in 5 days ($189.00)");
    expect((await row(id)).alertStage).toBe(7);
  });
});
