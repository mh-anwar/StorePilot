// The email-run lease and the edge cases around it: one run at a time across
// instances, takeover after a crash, release only by the holder, the cron
// route when locked, idempotency keys on every send, and a few email content
// and gating fixes.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alertIdempotencyKey, runDeadlineAlerts } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { EMAIL_RUN_LOCK, runEmailJobs } from "../../app/lib/alerts/scheduler.server";
import { runMonthlySummaries, summarize, summaryEmail } from "../../app/lib/alerts/summary.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { acquireLease, withJobLock } from "../../app/lib/job-lock.server";
import { loader as cronLoader } from "../../app/routes/cron.deadlines";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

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
  delete process.env.CRON_SECRET;
});

const at = (ms: number) => () => new Date(Date.UTC(2031, 0, 1) + ms);

describe("job lease", () => {
  it("lets exactly one of two concurrent acquires win", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => acquireLease("t", { now: at(0) })));
    const winners = results.filter(Boolean);
    expect(winners).toHaveLength(1);
    expect((await prisma.jobLock.findUniqueOrThrow({ where: { name: "t" } })).holder).toBe(winners[0]!.holder);
  });

  it("refuses while the lease is live and allows takeover once it expires", async () => {
    const first = await acquireLease("t", { ttlMs: 1000, now: at(0) });
    expect(first).not.toBeNull();
    expect(await acquireLease("t", { ttlMs: 1000, now: at(999) })).toBeNull();
    const second = await acquireLease("t", { ttlMs: 1000, now: at(1000) });
    expect(second).not.toBeNull();
    expect(second!.holder).not.toBe(first!.holder);
    // The old holder finds out it lost the lease and can't extend it.
    expect(await first!.extend()).toBe(false);
    expect(await second!.extend()).toBe(true);
  });

  it("is released only by its holder", async () => {
    const first = await acquireLease("t", { ttlMs: 1000, now: at(0) });
    const second = await acquireLease("t", { ttlMs: 1000, now: at(5000) });
    await first!.release(); // stale holder: no effect
    expect(await prisma.jobLock.findUnique({ where: { name: "t" } })).toMatchObject({ holder: second!.holder });
    await second!.release();
    expect(await prisma.jobLock.findUnique({ where: { name: "t" } })).toBeNull();
    expect(await acquireLease("t", { now: at(5001) })).not.toBeNull();
  });

  it("excludes two runs in the same process and releases even when the job throws", async () => {
    let inner: unknown;
    const outer = await withJobLock("t", async () => {
      inner = await withJobLock("t", async () => "nested");
      return "outer";
    });
    expect(outer).toEqual({ ran: true, value: "outer" });
    expect(inner).toMatchObject({ ran: false });
    await expect(withJobLock("t", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await prisma.jobLock.count()).toBe(0);
  });

  it("extends only when asked to, or when enough time has passed", async () => {
    let t = 0;
    const lease = await acquireLease("t", { ttlMs: 1000, now: () => new Date(Date.UTC(2031, 0, 1) + t) });
    const before = lease!.expiresAt.getTime();
    t = 500;
    expect(await lease!.extend({ ifOlderThanMs: 600 })).toBe(true);
    expect(lease!.expiresAt.getTime()).toBe(before);
    t = 700;
    expect(await lease!.extend({ ifOlderThanMs: 600 })).toBe(true);
    expect(lease!.expiresAt.getTime()).toBe(before + 700);
    // Past its expiry it always checks the database, however recent the last extension.
    t = 2000;
    await prisma.jobLock.update({ where: { name: "t" }, data: { holder: "someone-else" } });
    expect(await lease!.extend({ ifOlderThanMs: 60_000 })).toBe(false);
  });
});

async function alertStore() {
  const ctx = await makeStore({ plan: "growth" });
  ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com" } });
  await syncDisputes(ctx);
  // Welcome already sent, so these tests count deadline alerts only (welcome-email.test.ts covers it).
  await prisma.shop.update({ where: { id: ctx.shop.id }, data: { welcomeSentAt: NOW } });
  return ctx;
}

describe("email run under the lease", () => {
  it("skips when another run holds the lease, and sends once when two start together", async () => {
    await alertStore();
    const held = await acquireLease(EMAIL_RUN_LOCK);
    expect(await runEmailJobs(NOW)).toEqual({ skipped: "locked" });
    expect(outbox).toHaveLength(0);
    await held!.release();

    // Slow transport so both runs are in flight at once.
    setEmailTransport(async (m) => {
      await new Promise((r) => setTimeout(r, 50));
      outbox.push(m);
      return { sent: true };
    });
    const [a, b] = await Promise.all([runEmailJobs(NOW), runEmailJobs(NOW)]);
    expect([a, b].filter((r) => "skipped" in r && r.skipped === "locked")).toHaveLength(1);
    expect(outbox).toHaveLength(1);
    expect(await prisma.jobLock.count()).toBe(0);
  });

  it("stops a run that lost its lease before sending anything else", async () => {
    await alertStore();
    // This run stalled past its lease; another instance took it over.
    let t = 0;
    const lease = await acquireLease(EMAIL_RUN_LOCK, { ttlMs: 1000, now: () => new Date(NOW.getTime() + t) });
    t = 2000;
    expect(await acquireLease(EMAIL_RUN_LOCK, { now: () => new Date(NOW.getTime() + t) })).not.toBeNull();
    expect(await runDeadlineAlerts(NOW, { lease: lease! })).toMatchObject({ skipped: "lease lost", emails: 0 });
    expect(outbox).toHaveLength(0);
  });

  it("/cron/deadlines answers 200 with skipped: locked while a run is going", async () => {
    process.env.CRON_SECRET = "s3cret-value";
    await acquireLease(EMAIL_RUN_LOCK);
    const res = (await cronLoader({
      request: new Request("http://app.test/cron/deadlines", { headers: { authorization: "Bearer s3cret-value" } }),
    } as never)) as Response;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: "locked" });
  });
});

describe("idempotent sends", () => {
  it("keys each digest by shop and dispute stages, in any order", () => {
    const to = "owner@example.com";
    const a = alertIdempotencyKey("shop1", [{ id: "d1", stage: 7 }, { id: "d2", stage: 3 }], to);
    expect(alertIdempotencyKey("shop1", [{ id: "d2", stage: 3 }, { id: "d1", stage: 7 }], to)).toBe(a);
    expect(alertIdempotencyKey("shop1", [{ id: "d1", stage: 3 }, { id: "d2", stage: 3 }], to)).not.toBe(a);
    expect(alertIdempotencyKey("shop2", [{ id: "d1", stage: 7 }, { id: "d2", stage: 3 }], to)).not.toBe(a);
    // A fixed address gets a fresh key, so Resend's 409 for a reused key can't hide the resend.
    expect(alertIdempotencyKey("shop1", [{ id: "d1", stage: 7 }, { id: "d2", stage: 3 }], "new@example.com")).not.toBe(a);
    expect(a.length).toBeLessThanOrEqual(256);
  });

  it("sends the same key again after a crash before the stages were recorded", async () => {
    const ctx = await alertStore();
    await runDeadlineAlerts(NOW);
    // Simulate the crash: the email went out but alertStage never got written.
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id }, data: { alertStage: null } });
    await runDeadlineAlerts(NOW);
    expect(outbox).toHaveLength(2);
    expect(outbox[0].idempotencyKey).toMatch(/^alert\//);
    expect(outbox[1].idempotencyKey).toBe(outbox[0].idempotencyKey); // Resend drops the second
  });

  it("stops retrying a deadline alert the provider rejected for good, and says so once", async () => {
    const ctx = await alertStore();
    setEmailTransport(async () => ({ sent: false, reason: "resend 422: invalid to", permanent: true }));
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, failures: 1 });
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, failures: 0 });
    const logged = await prisma.activity.findMany({ where: { shopId: ctx.shop.id, kind: "alerted" } });
    expect(logged).toHaveLength(1);
    expect(logged[0].message).toMatch(/Couldn't email a deadline alert/);
  });

  it("retries a deadline alert after a temporary failure", async () => {
    await alertStore();
    setEmailTransport(async () => ({ sent: false, reason: "resend 503" }));
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ failures: 1 });
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ failures: 1 });
  });

  it("records the stages when the provider says the key was already used", async () => {
    const ctx = await alertStore();
    setEmailTransport(async () => ({ sent: true, duplicate: true }));
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1, failures: 0 });
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id, alertStage: { not: null } } })).toBeGreaterThan(0);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0 });
  });
});

describe("monthly summary edge cases", () => {
  const RUN_AT = new Date(Date.UTC(2031, 0, 3, 9));
  const dec = (day: number) => new Date(Date.UTC(2030, 11, day, 12));

  async function decemberStore() {
    const ctx = await makeStore({ plan: "growth" });
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com", installedAt: dec(1) } });
    await syncDisputes(ctx);
    const lost = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "LOST" } });
    await prisma.dispute.update({ where: { id: lost.id }, data: { finalizedOn: dec(15) } });
    return ctx;
  }

  it("keys the summary by shop and month", async () => {
    const ctx = await decemberStore();
    await runMonthlySummaries(RUN_AT);
    expect(outbox[0].idempotencyKey).toMatch(new RegExp(`^summary/${ctx.shop.id}/2030-12/[0-9a-f]{16}$`));
  });

  it("stops retrying a summary the provider rejected for good, and says so in the activity log", async () => {
    const ctx = await decemberStore();
    setEmailTransport(async () => ({ sent: false, reason: "resend 422: invalid to", permanent: true }));
    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ failures: 1 });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).summaryMonth).toBe("2030-12");
    expect(await prisma.activity.count({ where: { shopId: ctx.shop.id, message: { contains: "Couldn't email" } } })).toBe(1);
  });

  it("only counts disputes that can still be answered as open", async () => {
    const ctx = await decemberStore();
    const open = await prisma.dispute.findMany({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" } });
    expect(open.length).toBeGreaterThan(1);
    // Everything past due on the run date except one, which the merchant accepted.
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" }, data: { evidenceDueBy: dec(20) } });
    await prisma.dispute.update({ where: { id: open[0].id }, data: { evidenceDueBy: new Date(Date.UTC(2031, 0, 9)), decision: "ACCEPT" } });
    const s = await summarize(ctx.shop.id, "USD", dec(1), new Date(Date.UTC(2031, 0, 1)), RUN_AT);
    expect(s.openNow).toBe(0);
    await prisma.dispute.update({ where: { id: open[1].id }, data: { evidenceDueBy: new Date(Date.UTC(2031, 0, 9)) } });
    expect((await summarize(ctx.shop.id, "USD", dec(1), new Date(Date.UTC(2031, 0, 1)), RUN_AT)).openNow).toBe(1);
  });

  it("doesn't headline a month with only losses as '0 new disputes'", () => {
    const quietButLost = {
      opened: 0, openedCents: 0, openedOther: [], answered: 0, won: 0, wonCents: 0, wonOther: [], lost: 2,
      unanswered: 2, unansweredCents: 5000, unansweredOther: [], openNow: 0, currencyCode: "USD",
    };
    expect(summaryEmail("Juniper", "j.myshopify.com", "December 2030", quietButLost, "free").subject).toBe(
      "StorePilot in December 2030: 2 disputes closed",
    );
  });
});

