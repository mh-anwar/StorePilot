// Outcome emails: one digest per shop with the disputes the bank decided since
// install (and in the last 30 days), sent once, retried on transient failures.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { outcomeIdempotencyKey, runOutcomeEmails } from "../../app/lib/alerts/outcome.server";
import { runEmailJobs } from "../../app/lib/alerts/scheduler.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW as importTime } from "../helpers/store";

// Keep digest wins and the reporting date in the same calendar year.
const NOW = new Date("2026-06-15T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

beforeAll(() => {
  process.env.SHOPIFY_API_KEY = "test-client-id";
});
afterAll(() => {
  delete process.env.SHOPIFY_API_KEY;
  delete process.env.SHOPIFY_APP_STORE_URL;
});

let outbox: EmailMessage[] = [];
beforeEach(async () => {
  await resetDb();
  outbox = [];
  delete process.env.SHOPIFY_APP_STORE_URL;
  setEmailTransport(async (m) => {
    outbox.push(m);
    return { sent: true };
  });
});
afterEach(() => setEmailTransport(null));

async function shop(domain = "test-store.myshopify.com", installedDaysAgo = 90) {
  const ctx = await makeStore({ domain });
  return prisma.shop.update({
    where: { id: ctx.shop.id },
    data: { email: "owner@example.com", installedAt: ago(installedDaysAgo), welcomeSentAt: ago(installedDaysAgo) },
  });
}

let n = 0;
async function decided(
  shopId: string,
  status: "WON" | "LOST",
  finalizedDaysAgo: number,
  extra: { orderName?: string; amountCents?: number; evidenceSentOn?: Date | null; assessment?: string; decision?: string; submitted?: boolean } = {},
) {
  n++;
  return prisma.dispute.create({
    data: {
      shopId,
      shopifyId: `gid://shopify/ShopifyPaymentsDispute/outcome-${n}`,
      orderName: extra.orderName ?? `#${1000 + n}`,
      type: "CHARGEBACK",
      status,
      reason: "PRODUCT_NOT_RECEIVED",
      amountCents: extra.amountCents ?? 5_000,
      currencyCode: "USD",
      initiatedAt: ago(finalizedDaysAgo + 70),
      evidenceDueBy: ago(finalizedDaysAgo + 60),
      evidenceSentOn: extra.evidenceSentOn === undefined ? ago(finalizedDaysAgo + 62) : extra.evidenceSentOn,
      finalizedOn: ago(finalizedDaysAgo),
      assessment: extra.assessment,
      decision: extra.decision,
      // A StorePilot draft that went to the bank: the win is "with StorePilot".
      drafts: extra.submitted
        ? { create: { version: 1, source: "TEMPLATE", fields: "{}", submittedAt: ago(finalizedDaysAgo + 62) } }
        : undefined,
    },
  });
}

const assessment = JSON.stringify({
  score: 40,
  recommendation: "FIGHT",
  reasons: [],
  checklist: [
    { key: "delivery", label: "Delivery confirmation", status: "missing", detail: "No delivery scan", weight: 40 },
    { key: "refund_policy", label: "Refund policy", status: "weak", detail: "Short", weight: 10 },
    { key: "avs", label: "Address check", status: "strong", detail: "Match", weight: 20 },
  ],
});

const emailed = (id: string) => prisma.dispute.findUniqueOrThrow({ where: { id } }).then((d) => d.outcomeEmailedAt);

describe("outcome emails", () => {
  it("sends wins and losses in one digest, once", async () => {
    process.env.SHOPIFY_APP_STORE_URL = "https://apps.shopify.com/storepilot";
    const s = await shop();
    const won = await decided(s.id, "WON", 2, { orderName: "#1041", amountCents: 12_900, submitted: true });
    const lost = await decided(s.id, "LOST", 1, { orderName: "#1050", assessment });

    expect(await runOutcomeEmails(NOW)).toEqual({ emails: 1, failures: 0 });
    expect(outbox).toHaveLength(1);
    const [mail] = outbox;
    expect(mail.to).toBe("owner@example.com");
    expect(mail.subject).toBe("Dispute results: $129.00 won back, 1 dispute lost");
    expect(mail.text).toContain("You won $129.00 back on order #1041");
    expect(mail.text).toMatch(/Recovered with StorePilot in \d{4} so far: \$129\.00\./);
    expect(mail.text).not.toContain("https://apps.shopify.com/storepilot");
    expect(mail.text).toContain("Weak or missing in the evidence: Delivery confirmation (missing), Refund policy (weak).");
    expect(mail.text).toMatch(/Next time: Ship with tracking/);
    expect(mail.text).toMatch(/turn these emails off in StorePilot settings: https:\/\/.*\/settings/);
    expect(mail.html).toContain("<a href=");
    expect(mail.idempotencyKey).toBe(outcomeIdempotencyKey(s.id, [won.id, lost.id], "owner@example.com"));

    expect(await emailed(won.id)).not.toBeNull();
    expect(await emailed(lost.id)).not.toBeNull();
    expect(await prisma.activity.count({ where: { shopId: s.id, kind: "alerted" } })).toBe(1);

    expect(await runOutcomeEmails(NOW)).toEqual({ emails: 0, failures: 0 });
    expect(outbox).toHaveLength(1);
  });

  it("doesn't call a dispute the merchant accepted unanswered, or tell them off for it", async () => {
    const s = await shop();
    await decided(s.id, "LOST", 1, { orderName: "#1060", evidenceSentOn: null, decision: "ACCEPT", assessment });
    await decided(s.id, "LOST", 2, { orderName: "#1061", evidenceSentOn: null });

    expect(await runOutcomeEmails(NOW)).toMatchObject({ emails: 1 });
    const lines = outbox[0].text.split("\n");
    const accepted = lines.find((l) => l.includes("#1060"));
    const ignored = lines.find((l) => l.includes("#1061"));
    expect(accepted).toContain("You chose not to fight this one");
    expect(ignored).toContain("No response reached the bank");
    // One prevention tip (the ignored one's), no evidence gaps for the accepted one.
    expect(outbox[0].text.match(/Next time:/g)).toHaveLength(1);
    expect(outbox[0].text).not.toContain("Weak or missing");
  });

  it("skips outcomes decided before install or more than 30 days ago", async () => {
    const s = await shop("recent.myshopify.com", 10);
    const beforeInstall = await decided(s.id, "WON", 12);
    const oldShop = await shop("old.myshopify.com", 90);
    const tooOld = await decided(oldShop.id, "LOST", 31);
    // Other statuses and undecided disputes never count.
    await prisma.dispute.update({ where: { id: (await decided(oldShop.id, "WON", 1)).id }, data: { status: "ACCEPTED" } });

    expect(await runOutcomeEmails(NOW)).toEqual({ emails: 0, failures: 0 });
    expect(outbox).toHaveLength(0);
    expect(await emailed(beforeInstall.id)).toBeNull();
    expect(await emailed(tooOld.id)).toBeNull();

    // A win decided after install is emailed, and the old one isn't added to it or to the year total.
    // A win answered outside StorePilot (no submitted draft) is emailed but not "with StorePilot".
    const fresh = await decided(s.id, "WON", 1, { amountCents: 2_000, submitted: true });
    const elsewhere = await decided(s.id, "WON", 1, { amountCents: 3_000 });
    expect(await runOutcomeEmails(NOW)).toMatchObject({ emails: 1 });
    expect(outbox[0].text).toMatch(/so far: \$20\.00\./);
    expect(outbox[0].idempotencyKey).toBe(outcomeIdempotencyKey(s.id, [fresh.id, elsewhere.id], "owner@example.com"));
  });

  it("never mails outcomes from the first import", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com" } });
    await syncDisputes(ctx);
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id, status: { in: ["WON", "LOST"] } } })).toBeGreaterThan(0);
    expect(await runOutcomeEmails(importTime)).toEqual({ emails: 0, failures: 0 });
  });

  it("skips demo, uninstalled, opted-out and address-less shops", async () => {
    const demo = await shop("demo.myshopify.com");
    await prisma.shop.update({ where: { id: demo.id }, data: { isDemo: true } });
    const gone = await shop("gone.myshopify.com");
    await prisma.shop.update({ where: { id: gone.id }, data: { uninstalledAt: NOW } });
    const quiet = await shop("quiet.myshopify.com");
    await prisma.shop.update({ where: { id: quiet.id }, data: { deadlineAlerts: false, monthlySummary: false } });
    const nobody = await shop("nobody.myshopify.com");
    await prisma.shop.update({ where: { id: nobody.id }, data: { email: null, alertEmail: null } });
    for (const s of [demo, gone, quiet, nobody]) await decided(s.id, "WON", 1);

    expect(await runOutcomeEmails(NOW)).toEqual({ emails: 0, failures: 0 });
    expect(outbox).toHaveLength(0);

    // One switch on is enough, and an address added later still gets it.
    await prisma.shop.update({ where: { id: quiet.id }, data: { monthlySummary: true } });
    await prisma.shop.update({ where: { id: nobody.id }, data: { alertEmail: "later@example.com" } });
    expect(await runOutcomeEmails(NOW)).toMatchObject({ emails: 2 });
    expect(outbox.map((m) => m.to).sort()).toEqual(["later@example.com", "owner@example.com"]);
  });

  it("retries a transient failure next hour with the same key, and gives up on a rejected address", async () => {
    const s = await shop();
    const d = await decided(s.id, "LOST", 1);
    const keys: string[] = [];
    setEmailTransport(async (m) => {
      keys.push(m.idempotencyKey!);
      return { sent: false, reason: "resend 503" };
    });
    expect(await runOutcomeEmails(NOW)).toEqual({ emails: 0, failures: 1 });
    expect(await emailed(d.id)).toBeNull();

    setEmailTransport(async (m) => {
      keys.push(m.idempotencyKey!);
      return { sent: false, reason: "resend 422: invalid to", permanent: true };
    });
    expect(await runOutcomeEmails(new Date(NOW.getTime() + 3_600_000))).toEqual({ emails: 0, failures: 1 });
    expect(keys[0]).toBe(keys[1]);
    expect(await emailed(d.id)).not.toBeNull();
    const note = await prisma.activity.findFirstOrThrow({ where: { shopId: s.id, kind: "alerted" } });
    expect(note.message).toMatch(/Couldn't email the results/);

    expect(await runOutcomeEmails(new Date(NOW.getTime() + 7_200_000))).toEqual({ emails: 0, failures: 0 });
    expect(keys).toHaveLength(2);
  });

  it("is part of the hourly run", async () => {
    const s = await shop();
    await decided(s.id, "WON", 1);
    const r = await runEmailJobs(NOW);
    expect(r).toMatchObject({ outcome: { emails: 1, failures: 0 } });
    expect(outbox.filter((m) => m.idempotencyKey?.startsWith("outcome/"))).toHaveLength(1);
  });
});
