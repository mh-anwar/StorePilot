// Welcome email: once per shop after the first import, only for real,
// installed shops that can receive email, with a stable idempotency key.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GROWTH_ADDS } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { runEmailJobs } from "../../app/lib/alerts/scheduler.server";
import { runWelcomeEmails, welcomeEmail, welcomeIdempotencyKey, type WelcomeFacts } from "../../app/lib/alerts/welcome.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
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
    return { sent: true };
  });
});
afterEach(() => setEmailTransport(null));

async function newStore(opts: { plan?: string; domain?: string; sync?: boolean } = {}) {
  const ctx = await makeStore({ plan: opts.plan ?? "free", domain: opts.domain });
  ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com", installedAt: NOW } });
  if (opts.sync !== false) await syncDisputes(ctx);
  // A missing policy, so the email has a setup step to name.
  await prisma.shop.update({ where: { id: ctx.shop.id }, data: { refundPolicy: null } });
  return ctx;
}

const shopRow = (id: string) => prisma.shop.findUniqueOrThrow({ where: { id } });

describe("welcome email", () => {
  it("goes out once after the first sync, with open disputes, losses and setup steps left", async () => {
    const ctx = await newStore({ sync: false });
    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 0 });

    await syncDisputes(ctx);
    // At least one dispute lost with no response, so the "lost without a response" line shows.
    const lost = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "LOST" } });
    await prisma.dispute.update({ where: { id: lost.id }, data: { evidenceSentOn: null } });
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { refundPolicy: null } });

    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 1, failures: 0 });
    const [mail] = outbox;
    expect(mail.to).toBe("owner@example.com");
    expect(mail.idempotencyKey).toBe(`welcome/${ctx.shop.id}`);
    expect(mail.subject).toMatch(/^StorePilot is set up: \d+ disputes? needs? a response, the first due/);
    expect(mail.text).toMatch(/The nearest deadline: .+ is due/);
    expect(mail.text).toMatch(/is due .+ \(by [A-Z][a-z]{2} \d+, \d+:\d{2} [AP]M UTC\)\./);
    expect(mail.text).toMatch(/closed as lost without a response/);
    expect(mail.text).toContain("- Check your refund and shipping policies: https://");
    expect(mail.text).not.toContain("Import your disputes");
    expect(mail.text).toContain(GROWTH_ADDS);
    expect(mail.text).toMatch(/turn these emails off in StorePilot settings: https:\/\/.*\/settings/);
    expect(mail.html).toContain("<a href=");
    expect((await shopRow(ctx.shop.id)).welcomeSentAt).not.toBeNull();
    expect(await prisma.activity.count({ where: { shopId: ctx.shop.id, kind: "alerted" } })).toBe(1);

    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 0 });
    expect(outbox).toHaveLength(1);
  });

  it("is part of the hourly run", async () => {
    await newStore({ plan: "growth" });
    const r = await runEmailJobs(NOW);
    expect(r).toMatchObject({ welcome: { emails: 1 } });
    const welcome = outbox.find((m) => m.idempotencyKey?.startsWith("welcome/"));
    expect(welcome?.text).toMatch(/7, 3 and 1 day before its deadline/);
    expect(welcome?.text).not.toContain("Growth adds");
  });

  it("skips demo, uninstalled, opted-out, address-less and older installs", async () => {
    const demo = await newStore({ domain: "demo.myshopify.com" });
    await prisma.shop.update({ where: { id: demo.shop.id }, data: { isDemo: true } });
    const gone = await newStore({ domain: "gone.myshopify.com" });
    await prisma.shop.update({ where: { id: gone.shop.id }, data: { uninstalledAt: NOW } });
    const optedOut = await newStore({ domain: "quiet.myshopify.com" });
    await prisma.shop.update({ where: { id: optedOut.shop.id }, data: { deadlineAlerts: false, monthlySummary: false } });
    const noAddress = await newStore({ domain: "nobody.myshopify.com" });
    await prisma.shop.update({ where: { id: noAddress.shop.id }, data: { email: null, alertEmail: null } });
    const old = await newStore({ domain: "old.myshopify.com" });
    await prisma.shop.update({ where: { id: old.shop.id }, data: { installedAt: new Date(NOW.getTime() - 8 * 86_400_000) } });

    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 0, failures: 0 });
    expect(outbox).toHaveLength(0);

    // The address-less shop isn't marked done: adding an address later still gets it the email.
    expect((await shopRow(noAddress.shop.id)).welcomeSentAt).toBeNull();
    await prisma.shop.update({ where: { id: noAddress.shop.id }, data: { alertEmail: "later@example.com" } });
    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 1 });
    expect(outbox[0].to).toBe("later@example.com");
  });

  it("still welcomes a store with only deadline alerts off, and says they're off", async () => {
    const ctx = await newStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { deadlineAlerts: false } });
    await runWelcomeEmails(NOW);
    expect(outbox[0].text).toMatch(/Deadline alerts are off/);
    expect(outbox[0].text).not.toContain(GROWTH_ADDS);
  });

  it("retries a failed send next hour, but gives up on a rejected address", async () => {
    const ctx = await newStore();
    setEmailTransport(async () => ({ sent: false, reason: "down" }));
    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 0, failures: 1 });
    expect((await shopRow(ctx.shop.id)).welcomeSentAt).toBeNull();

    const keys: string[] = [];
    setEmailTransport(async (m) => {
      keys.push(m.idempotencyKey!);
      return { sent: false, reason: "resend 422", permanent: true };
    });
    expect(await runWelcomeEmails(NOW)).toMatchObject({ failures: 1 });
    expect((await shopRow(ctx.shop.id)).welcomeSentAt).not.toBeNull();
    expect(keys).toEqual([welcomeIdempotencyKey(ctx.shop.id)]);
    expect(await runWelcomeEmails(NOW)).toMatchObject({ emails: 0, failures: 0 });
  });
});

describe("welcome email text", () => {
  const facts: WelcomeFacts = {
    open: 0,
    nearest: null,
    unanswered: 0,
    unansweredCents: 0,
    unansweredOther: [],
    currencyCode: "USD",
    plan: "free",
    alertsOn: true,
    missingSteps: [],
  };

  it("says there's nothing open and promises an email when one arrives", () => {
    const { subject, text } = welcomeEmail("Juniper", "j.myshopify.com", facts);
    expect(subject).toBe("StorePilot is set up and watching for disputes");
    expect(text).toContain("No open disputes right now. We'll email you when one arrives.");
    expect(text).not.toMatch(/lost without a response/);
    expect(text).not.toMatch(/Still to set up/);
  });

  it("doesn't promise an arrival email when deadline alerts are off", () => {
    const { text } = welcomeEmail("Juniper", "j.myshopify.com", { ...facts, alertsOn: false });
    expect(text).not.toContain("We'll email you when one arrives");
    expect(text).toContain("Deadline alerts are off");
  });

  it("names money lost in other currencies separately", () => {
    const { text } = welcomeEmail("Juniper", "j.myshopify.com", {
      ...facts,
      unanswered: 2,
      unansweredCents: 5000,
      unansweredOther: [{ currencyCode: "EUR", count: 1, cents: 4000 }],
    });
    expect(text).toContain("2 disputes on record ($50.00 + €40.00) closed as lost without a response.");
  });

  it("keeps the key stable for a shop", () => {
    expect(welcomeIdempotencyKey("shop_1")).toBe("welcome/shop_1");
    expect(welcomeIdempotencyKey("shop_1")).toBe(welcomeIdempotencyKey("shop_1"));
  });
});
