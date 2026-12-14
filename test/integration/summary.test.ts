// Monthly summary emails: content from last month's disputes, once per month,
// quiet months skipped, opt-out respected, failures retried.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { previousMonth, runMonthlySummaries } from "../../app/lib/alerts/summary.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

// Fixed clock: the run on Jan 3 2031 summarizes December 2030.
const RUN_AT = new Date(Date.UTC(2031, 0, 3, 9));
const dec = (day: number) => new Date(Date.UTC(2030, 11, day, 12));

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

async function storeWithDecember(plan: string, domain = "test-store.myshopify.com") {
  const ctx = await makeStore({ plan, domain });
  await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com", installedAt: dec(1) } });
  await syncDisputes(ctx);
  // Move a few fixture disputes into December so the month has activity.
  const won = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "WON" } });
  const lost = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "LOST" } });
  const open = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" } });
  await prisma.dispute.update({ where: { id: won.id }, data: { finalizedOn: dec(10) } });
  await prisma.dispute.update({ where: { id: lost.id }, data: { finalizedOn: dec(15), evidenceSentOn: null } });
  await prisma.dispute.update({ where: { id: open.id }, data: { initiatedAt: dec(12) } });
  // Open disputes are still answerable on the run date (fixture deadlines follow the real clock).
  await prisma.dispute.updateMany({
    where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE" },
    data: { evidenceDueBy: new Date(Date.UTC(2031, 0, 10)) },
  });
  return { ctx, won, lost, open };
}

describe("monthly summary", () => {
  it("names the month and the money recovered, and sends once", async () => {
    expect(previousMonth(RUN_AT)).toMatchObject({ key: "2030-12", label: "December 2030" });
    const { ctx } = await storeWithDecember("growth");

    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 1, failures: 0 });
    expect(outbox[0].to).toBe("owner@example.com");
    expect(outbox[0].subject).toBe("StorePilot in December 2030: $264.00 recovered");
    expect(outbox[0].text).toContain("- New disputes: 1");
    expect(outbox[0].text).toContain("- Won: 1 ($264.00 back in your account)");
    expect(outbox[0].text).toMatch(/closed as lost without a response\. Deadline alerts are on/);
    expect(outbox[0].text).toMatch(/still need a response/);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).summaryMonth).toBe("2030-12");

    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 0 });
    expect(outbox).toHaveLength(1);
  });

  it("doesn't count a dispute the merchant accepted as lost without a response", async () => {
    const { lost } = await storeWithDecember("growth");
    await prisma.dispute.update({ where: { id: lost.id }, data: { decision: "ACCEPT" } });
    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 1 });
    expect(outbox[0].text).toContain("- Lost: 1");
    expect(outbox[0].text).not.toContain("without a response");
  });

  it("uses the shop's own calendar month", async () => {
    expect(previousMonth(new Date("2031-01-01T02:00:00Z"), "Asia/Tokyo")).toMatchObject({
      key: "2030-12",
      label: "December 2030",
      start: new Date("2030-11-30T15:00:00Z"),
      end: new Date("2030-12-31T15:00:00Z"),
    });
    // Still Dec 31 in Toronto: last month there is November.
    expect(previousMonth(new Date("2031-01-01T02:00:00Z"), "America/Toronto")).toMatchObject({
      key: "2030-11",
      start: new Date("2030-11-01T04:00:00Z"),
      end: new Date("2030-12-01T05:00:00Z"),
    });
    expect(previousMonth(new Date("2031-01-15T00:00:00Z"), null).key).toBe("2030-12");
  });

  it("waits for December to end in the shop's zone before summarizing it", async () => {
    const { ctx } = await storeWithDecember("growth");
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { timezone: "America/Toronto" } });
    // Jan 1, 02:00 UTC is Dec 31, 9 PM in Toronto.
    await runMonthlySummaries(new Date("2031-01-01T02:00:00Z"));
    expect(outbox.some((e) => e.subject.includes("December 2030"))).toBe(false);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).summaryMonth).not.toBe("2030-12");
    await runMonthlySummaries(new Date("2031-01-01T06:00:00Z"));
    expect(outbox.at(-1)!.subject).toBe("StorePilot in December 2030: $264.00 recovered");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).summaryMonth).toBe("2030-12");
  });

  it("tells Free stores what their alerts cover and what Growth adds", async () => {
    await storeWithDecember("free");
    await runMonthlySummaries(RUN_AT);
    expect(outbox[0].text).toMatch(/Deadline alerts are on \(an email when a dispute arrives and on its last day\)/);
    expect(outbox[0].text).toMatch(/Growth adds reminders 7 and 3 days before the deadline/);
    expect(outbox[0].text).toMatch(/turn these emails off in StorePilot settings: https:\/\/.*\/settings/);
    expect(outbox[0].html).toContain("<p ");
  });

  it("says so when the store turned deadline alerts off", async () => {
    const { ctx } = await storeWithDecember("growth");
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { deadlineAlerts: false } });
    await runMonthlySummaries(RUN_AT);
    expect(outbox[0].text).toMatch(/Deadline alerts are off\. Turn them on in Settings/);
  });

  it("skips quiet months and stores that opted out, and retries failed sends", async () => {
    const quiet = await makeStore({ domain: "quiet.myshopify.com" });
    await prisma.shop.update({ where: { id: quiet.shop.id }, data: { email: "q@example.com", installedAt: dec(1) } });
    const { ctx } = await storeWithDecember("growth");
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { monthlySummary: false } });
    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 0, quiet: 1 });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: quiet.shop.id } })).summaryMonth).toBe("2030-12");

    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { monthlySummary: true } });
    setEmailTransport(async () => ({ sent: false, reason: "down" }));
    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 0, failures: 1 });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } })).summaryMonth).toBeNull();
  });

  it("doesn't summarize a month the store hadn't installed in yet", async () => {
    const { ctx } = await storeWithDecember("growth");
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { installedAt: new Date(Date.UTC(2031, 0, 2)) } });
    expect(await runMonthlySummaries(RUN_AT)).toMatchObject({ emails: 0 });
  });
});
