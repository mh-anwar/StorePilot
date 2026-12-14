// Deadline alert emails end to end: who gets them, when, and that a rerun
// never sends the same stage twice.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ALERTS_FAILING_PREFIX, alertHealth, runDeadlineAlerts } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { decide } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { settingsAction } from "../../app/lib/handlers.server";
import { loader as cronLoader } from "../../app/routes/cron.deadlines";
import { loader as healthLoader } from "../../app/routes/healthz";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

// Links into the app (settings, setup steps) need the app's client id, as in production.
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
    return { sent: true, id: `msg-${outbox.length}` };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  setEmailTransport(null);
  delete process.env.CRON_SECRET;
});

async function growthStore(opts: { plan?: string } = {}) {
  const ctx = await makeStore({ plan: opts.plan ?? "growth" });
  ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@junipertrail.example.com" } });
  await syncDisputes(ctx);
  return ctx;
}

const openAlertable = (shopId: string) =>
  prisma.dispute.count({ where: { shopId, status: "NEEDS_RESPONSE", evidenceDueBy: { gt: NOW } } });

describe("deadline alerts", () => {
  it("sends one digest for every open dispute, then nothing until a deadline crosses a threshold", async () => {
    const ctx = await growthStore();
    const expected = await openAlertable(ctx.shop.id);
    expect(expected).toBeGreaterThan(0);

    const first = await runDeadlineAlerts(NOW);
    expect(first).toMatchObject({ emails: 1, disputes: expected, failures: 0 });
    expect(outbox[0].to).toBe("owner@junipertrail.example.com");
    expect(outbox[0].subject).toMatch(/chargeback/i);

    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, disputes: 0 });

    // Push one dispute's deadline into the 1-day window: only it gets emailed.
    const d = await prisma.dispute.findFirstOrThrow({
      where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", alertStage: { gt: 1 } },
    });
    await prisma.dispute.update({ where: { id: d.id }, data: { evidenceDueBy: new Date(NOW.getTime() + 20 * 3600_000) } });
    const again = await runDeadlineAlerts(NOW);
    expect(again).toMatchObject({ emails: 1, disputes: 1 });
    expect(outbox[1].subject).toContain("due within 24 hours");
    expect((await prisma.activity.count({ where: { shopId: ctx.shop.id, kind: "alerted" } }))).toBe(2);
  });

  it("leaves out accepted disputes and uses the alert address when set", async () => {
    const ctx = await growthStore();
    const open = await prisma.dispute.findMany({
      where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", evidenceDueBy: { gt: NOW } },
    });
    await decide(ctx, open[0].id, "ACCEPT");
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { alertEmail: "disputes@junipertrail.example.com" } });
    const r = await runDeadlineAlerts(NOW);
    expect(r.disputes).toBe(open.length - 1);
    expect(outbox[0].to).toBe("disputes@junipertrail.example.com");
  });

  it("Free shops get the arrival email and the last-day one, not the 7- and 3-day reminders", async () => {
    const ctx = await growthStore({ plan: "free" });
    const expected = await openAlertable(ctx.shop.id);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ shops: 1, emails: 1, disputes: expected });
    expect(outbox[0].text).toMatch(/Growth adds reminders 7 and 3 days before/);
    expect(outbox[0].text).toContain("/settings");
    expect(outbox[0].html).toContain("<a href=");

    // Arrival already sent for every dispute; walk one through 6, 2 and under 1 day left.
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id }, data: { alertStage: 99 } });
    const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", evidenceDueBy: { gt: NOW } } });
    const dueIn = (hours: number) =>
      prisma.dispute.update({ where: { id: d.id }, data: { evidenceDueBy: new Date(NOW.getTime() + hours * 3600_000) } });
    await dueIn(6 * 24);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0 });
    await dueIn(2 * 24);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0 });
    expect((await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } })).alertStage).toBe(99);
    await dueIn(20);
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1, disputes: 1 });
    expect(outbox[1].subject).toContain("due within 24 hours");
    expect(outbox[1].text).toContain("This is the last reminder before the deadline.");
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0 });
  });

  it("paid shops still get the 7- and 3-day reminders", async () => {
    const ctx = await growthStore();
    await runDeadlineAlerts(NOW);
    // One dispute back to "arrival sent"; the others keep their recorded stages.
    const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", evidenceDueBy: { gt: NOW } } });
    await prisma.dispute.update({ where: { id: d.id }, data: { alertStage: 99 } });
    const dueIn = (hours: number) =>
      prisma.dispute.update({ where: { id: d.id }, data: { evidenceDueBy: new Date(NOW.getTime() + hours * 3600_000) } });
    for (const [hours, phrase] of [[6 * 24 + 1, "due in 6 days"], [2 * 24 + 1, "due in 2 days"], [20, "due within 24 hours"]] as const) {
      await dueIn(hours);
      expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1, disputes: 1 });
      expect(outbox.at(-1)!.subject).toContain(phrase);
      expect(outbox.at(-1)!.text).not.toMatch(/Growth adds/);
    }
  });

  it("skips demo shops, shops that turned alerts off, uninstalled shops and unconfigured servers", async () => {
    const demo = await growthStore();
    await prisma.shop.update({ where: { id: demo.shop.id }, data: { isDemo: true } });
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ shops: 0, emails: 0 });

    await resetDb();
    const off = await growthStore();
    await prisma.shop.update({ where: { id: off.shop.id }, data: { deadlineAlerts: false } });
    expect((await runDeadlineAlerts(NOW)).emails).toBe(0);
    await prisma.shop.update({ where: { id: off.shop.id }, data: { deadlineAlerts: true, uninstalledAt: NOW } });
    expect((await runDeadlineAlerts(NOW)).emails).toBe(0);

    setEmailTransport(null);
    const saved = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ skipped: "email not configured" });
    if (saved) process.env.RESEND_API_KEY = saved;
  });

  it("does not mark disputes as alerted when the email fails, so the next run retries", async () => {
    const ctx = await growthStore();
    setEmailTransport(async () => ({ sent: false, reason: "provider down" }));
    expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 0, failures: 1 });
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id, alertStage: { not: null } } })).toBe(0);
  });

  it("tells the merchant once and flags /healthz when alerts keep failing for hours", async () => {
    const ctx = await growthStore();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setEmailTransport(async () => ({ sent: false, reason: "resend 403: invalid_api_key", problem: "config" }));
    const failing = () =>
      prisma.activity.findMany({ where: { shopId: ctx.shop.id, message: { startsWith: ALERTS_FAILING_PREFIX } } });

    // Just arrived: the next run may still send it, nothing to say yet.
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id }, data: { createdAt: new Date(NOW.getTime() - 30 * 60_000) } });
    await runDeadlineAlerts(NOW);
    expect(await failing()).toHaveLength(0);
    expect(await alertHealth(NOW)).toEqual({ configured: true, overdue: 0, shops: 0 });

    // Owed for three hours and still failing: one activity line, not one an hour.
    await prisma.dispute.updateMany({ where: { shopId: ctx.shop.id }, data: { createdAt: new Date(NOW.getTime() - 3 * 3_600_000) } });
    await runDeadlineAlerts(NOW);
    await runDeadlineAlerts(new Date(NOW.getTime() + 3_600_000));
    const notes = await failing();
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/nothing to change in your settings/);
    expect(notes[0].message).not.toContain("resend");
    const health = await alertHealth(NOW);
    expect(health).toMatchObject({ configured: true, shops: 1 });
    expect(health.overdue).toBeGreaterThan(0);

    const probe = await healthLoader({ request: new Request("http://app.test/healthz?strict=1"), params: {}, context: {} } as never);
    expect(probe.status).toBe(503);
    expect(await probe.json()).toMatchObject({ ok: false, alerts: { overdue: health.overdue } });

    // Once they go out, nothing is owed.
    setEmailTransport(async () => ({ sent: true }));
    await runDeadlineAlerts(NOW);
    expect(await alertHealth(NOW)).toMatchObject({ overdue: 0 });
  });

  it("settings turn alerts off and validate the address", async () => {
    const ctx = await growthStore();
    const form = (f: Record<string, string>) =>
      new Request("http://app.test/app/settings", { method: "POST", body: new URLSearchParams({ intent: "save", ...f }) });
    expect(await settingsAction(ctx, form({ alertEmail: "nope", deadlineAlerts: "true" }))).toMatchObject({ ok: false });
    expect(await settingsAction(ctx, form({ alertEmail: "a@b.co", deadlineAlerts: "false" }))).toMatchObject({ ok: true });
    const row = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
    expect(row).toMatchObject({ alertEmail: "a@b.co", deadlineAlerts: false });
    // A save without the alert fields (older client) leaves them alone.
    await settingsAction(ctx, form({}));
    expect(await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).toMatchObject({ alertEmail: "a@b.co", deadlineAlerts: false });
  });
});

describe("test email from settings", () => {
  const testEmail = () => new Request("http://app.test/app/settings", { method: "POST", body: new URLSearchParams({ intent: "test_email" }) });

  it("goes to the alert address, or the store email when none is set", async () => {
    const ctx = await growthStore();
    expect(await settingsAction(ctx, testEmail())).toMatchObject({ ok: true });
    expect(outbox[0]).toMatchObject({ to: "owner@junipertrail.example.com", subject: "StorePilot test email" });
    ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { alertEmail: "disputes@example.com" } });
    await settingsAction(ctx, testEmail());
    expect(outbox[1].to).toBe("disputes@example.com");
  });

  it("goes to the address typed in the form, even before it's saved", async () => {
    const ctx = await growthStore();
    ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { alertEmail: "old@example.com" } });
    const typed = (alertEmail: string) =>
      new Request("http://app.test/app/settings", { method: "POST", body: new URLSearchParams({ intent: "test_email", alertEmail }) });
    await settingsAction(ctx, typed(" new@example.com "));
    expect(outbox[0].to).toBe("new@example.com");
    // Cleared field: the store's email, as a save would use.
    await settingsAction(ctx, typed(""));
    expect(outbox[1].to).toBe("owner@junipertrail.example.com");
    expect(await settingsAction(ctx, typed("nope"))).toMatchObject({ ok: false });
    expect(outbox).toHaveLength(2);
  });

  it("explains why when it can't send", async () => {
    const ctx = await growthStore();
    // The provider's raw text stays in the log; the banner says what to do.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setEmailTransport(async () => ({ sent: false, reason: 'resend 422: {"name":"validation_error"}', permanent: true, problem: "address" }));
    const refused = await settingsAction(ctx, testEmail());
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("Check the alert address in Settings") });
    expect(JSON.stringify(refused)).not.toContain("resend");
    setEmailTransport(async () => ({ sent: false, reason: "The operation was aborted due to timeout", problem: "unavailable" }));
    expect(await settingsAction(ctx, testEmail())).toMatchObject({ ok: false, error: expect.stringContaining("Try again in a few minutes") });
    setEmailTransport(null);
    const saved = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    expect(await settingsAction(ctx, testEmail())).toMatchObject({ ok: false, error: expect.stringContaining("temporarily unavailable") });
    if (saved) process.env.RESEND_API_KEY = saved;
  });
});

describe("/cron/deadlines", () => {
  const call = (auth?: string) =>
    cronLoader({
      request: new Request("http://app.test/cron/deadlines", auth ? { headers: { authorization: auth } } : {}),
    } as never) as Promise<Response>;

  it("is hidden without CRON_SECRET and needs the bearer token with it", async () => {
    expect((await call("Bearer x")).status).toBe(404);
    process.env.CRON_SECRET = "s3cret-value";
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong-value")).status).toBe(401);
    const ok = await call("Bearer s3cret-value");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ emails: 0 });
  });
});
