// R1 review: the Pro auto-draft and "Prepare response" must not both draft.
//
// "Prepare response" (the card, the dispute page, the bulk job) holds the
// `prepare:<disputeId>` claim so two of them write one draft. The auto-draft
// that follows a disputes/create webhook did not take that claim: it only
// counted drafts first. A merchant who clicks "Prepare response" on a dispute
// that arrived seconds ago (its job is still reading Shopify or waiting for
// Claude) got two drafts and, on an AI plan, two Claude calls.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { prepareClaimName, prepareDispute } from "../../app/lib/disputes/prepare.server";
import { acceptDisputeWebhook } from "../../app/lib/disputes/sync.server";
import { acquireLease } from "../../app/lib/job-lock.server";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { queueDisputeProcess } from "../../app/lib/jobs/dispute-jobs.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

beforeEach(resetDb);
afterEach(() => setAdminProvider(null));

const HOUR = 3600_000;

/** A Pro store whose disputes/create webhook was just accepted: row stored, job queued. */
async function proStoreWithQueuedDispute(n: number) {
  const ctx = await makeStore({ plan: "pro" });
  const { dispute, order } = incomingDemoDispute(NOW, n);
  ctx.admin.addDispute(dispute, order);
  setAdminProvider(async (shop) => (shop.id === ctx.shop.id ? ctx.admin : null));
  const accepted = await acceptDisputeWebhook({ shop: ctx.shop }, webhookPayloadFor(dispute));
  await queueDisputeProcess(ctx.shop, { shopifyId: accepted.row.shopifyId, created: accepted.created }, `review-r1:${n}`);
  return { ctx, row: accepted.row };
}

const drafts = (disputeId: string) => prisma.evidenceDraft.count({ where: { disputeId } });

describe("auto-draft and Prepare response on the same dispute", () => {
  it("the job waits while a Prepare response click holds the claim, then finds its draft", async () => {
    const { ctx, row } = await proStoreWithQueuedDispute(61);

    // A click on "Prepare response" is in flight: it holds the claim.
    const click = await acquireLease(prepareClaimName(row.id));
    expect(click).not.toBeNull();

    // The job must not draft alongside it. It comes back later instead.
    expect(await runJobsOnce()).toMatchObject({ ran: 1, retry: 1 });
    expect(await drafts(row.id)).toBe(0);

    // The click finishes and writes its draft.
    await click!.release();
    expect(await prepareDispute(ctx, row.id)).toMatchObject({ ok: true, drafted: true });
    expect(await drafts(row.id)).toBe(1);

    // The job's retry sees that draft and adds nothing.
    expect(await runJobsOnce({ now: () => new Date(Date.now() + HOUR) })).toMatchObject({ ran: 1, done: 1 });
    expect(await drafts(row.id)).toBe(1);
  });

  it("run at the same moment they write one draft and charge one pack", async () => {
    const { ctx, row } = await proStoreWithQueuedDispute(62);
    await Promise.all([runJobsOnce(), prepareDispute(ctx, row.id)]);
    // Whoever lost the claim retries or reports "busy"; let the job's retry run.
    await runJobsOnce({ now: () => new Date(Date.now() + HOUR) });
    expect(await drafts(row.id)).toBe(1);
    expect(await prisma.activity.count({ where: { disputeId: row.id, kind: "drafted" } })).toBe(1);
    expect(await prisma.activity.count({ where: { disputeId: row.id, kind: "pack_built" } })).toBe(1);
    expect(await prisma.job.findFirstOrThrow()).toMatchObject({ status: "done" });
  });

  it("on its last try the job gives way to the click instead of failing", async () => {
    const { row } = await proStoreWithQueuedDispute(63);
    await prisma.job.updateMany({ data: { maxAttempts: 1 } });
    const click = await acquireLease(prepareClaimName(row.id));
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });
    expect(await drafts(row.id)).toBe(0);
    await click!.release();
  });
});
