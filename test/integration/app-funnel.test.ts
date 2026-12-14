// App activation funnel for real installs (lib/funnel.server.ts appFunnelReport)
// and its place in /ops/funnel next to the demo counts.
import { afterEach, beforeEach, expect, it } from "vitest";
import { appCohortsCsv, appFunnelReport, track } from "../../app/lib/funnel.server";
import { loader as opsLoader } from "../../app/routes/ops.funnel";
import { prisma, resetDb } from "../helpers/db";

beforeEach(resetDb);
afterEach(() => {
  delete process.env.CRON_SECRET;
});

const NOW = new Date("2026-12-10T12:00:00Z"); // a Thursday; this week starts Monday 2026-12-07
const DAY = 86_400_000;
const at = (iso: string, plusDays = 0) => new Date(new Date(iso).getTime() + plusDays * DAY);
const args = (request: Request) => ({ request, params: {}, context: {} }) as never;
const get = (url: string, headers: Record<string, string> = {}) => new Request(`http://app.test${url}`, { headers });

let n = 0;
async function shop(data: Record<string, unknown>) {
  n++;
  return prisma.shop.create({ data: { domain: `s${n}.myshopify.com`, ...data } as never });
}
async function dispute(shopId: string, data: Record<string, unknown> = {}) {
  n++;
  return prisma.dispute.create({
    data: {
      shopId,
      shopifyId: `gid://shopify/ShopifyPaymentsDispute/${n}`,
      type: "CHARGEBACK",
      status: "NEEDS_RESPONSE",
      reason: "FRAUDULENT",
      amountCents: 1000,
      currencyCode: "USD",
      initiatedAt: at("2026-10-01T00:00:00Z"),
      ...data,
    } as never,
  });
}
const activity = (shopId: string, kind: string, createdAt: Date) =>
  prisma.activity.create({ data: { shopId, kind, message: kind, createdAt } });

it("groups real installs into weekly cohorts with each activation step", async () => {
  const wk = "2026-11-02T10:00:00Z"; // Monday of cohort week 2026-11-02
  // Fully activated store.
  const a = await shop({
    installedAt: at(wk),
    lastSyncedAt: at(wk, 0.1),
    supportEmail: "help@a.test",
    refundPolicy: "30 days",
    shippingPolicy: "3-5 days",
    plan: "growth",
    reviewRequestedAt: at(wk, 20),
  });
  await activity(a.id, "pack_built", at(wk, 1));
  await activity(a.id, "pack_built", at(wk, 2));
  await activity(a.id, "submitted", at(wk, 3));
  // Synced, email but one policy missing; pack too late; submission only on the draft.
  const b = await shop({ installedAt: at(wk, 3), lastSyncedAt: at(wk, 3), supportEmail: "b@b.test", shippingPolicy: "x" }); // no refund policy: setup not complete
  await activity(b.id, "pack_built", at(wk, 3 + 31));
  const bd = await dispute(b.id);
  await prisma.evidenceDraft.create({ data: { disputeId: bd.id, version: 1, source: "TEMPLATE", fields: "{}", submittedAt: at(wk, 5) } });
  // Uninstalled on day 2; paid plan left over must not count as paid now.
  await shop({ installedAt: at(wk, 6), uninstalledAt: at(wk, 8), plan: "pro" });
  // Uninstalled after 10 days: not early churn.
  await shop({ installedAt: at(wk, 1), uninstalledAt: at(wk, 11) });
  // Reinstalled: a pack from the earlier install doesn't count, the one after does.
  const r = await shop({ installedAt: at("2026-11-23T00:00:00Z") });
  await activity(r.id, "pack_built", at("2026-11-23T00:00:00Z", -20));
  await activity(r.id, "pack_built", at("2026-11-23T00:00:00Z", 4));
  // Demo stores and stores older than 12 weeks are left out.
  const demo = await shop({ isDemo: true, installedAt: at(wk), lastSyncedAt: at(wk), plan: "pro" });
  await activity(demo.id, "submitted", at(wk, 1));
  await shop({ installedAt: at("2026-09-20T00:00:00Z"), lastSyncedAt: at("2026-09-20T00:00:00Z") });

  const report = await appFunnelReport(NOW);
  expect(report.since).toBe("2026-09-21");
  expect(report.weeks).toBe(12);
  expect(report.cohorts).toHaveLength(12);
  expect(report.cohorts[0].week).toBe("2026-09-21");
  expect(report.cohorts[11].week).toBe("2026-12-07");
  const nov2 = report.cohorts.find((c) => c.week === "2026-11-02")!;
  expect(nov2).toEqual({
    week: "2026-11-02",
    installed: 4,
    synced: 2,
    setupComplete: 1,
    packBuilt: 1,
    submitted: 2,
    paidNow: 1,
    uninstalled7d: 1,
    reviewAsked: 1,
  });
  expect(report.cohorts.find((c) => c.week === "2026-11-23")).toMatchObject({ installed: 1, packBuilt: 1 });
  const others = report.cohorts.filter((c) => c.week !== "2026-11-02" && c.week !== "2026-11-23");
  expect(others.every((c) => c.installed === 0)).toBe(true);
  expect(report.totals).toMatchObject({ shops: 6, installedNow: 4, paidNow: 1 });
  expect(report.note).toMatch(/shop\/redact/);

  const csv = appCohortsCsv(report).trim().split("\n");
  expect(csv[0]).toBe("week,installed,synced,setupComplete,packBuilt,submitted,paidNow,uninstalled7d,reviewAsked");
  expect(csv).toContain("2026-11-02,4,2,1,1,2,1,1,1");
  expect(csv).toHaveLength(13);
});

it("keeps recovered money per currency and counts answered vs expired, demo excluded", async () => {
  const s = await shop({ installedAt: at("2026-06-01T00:00:00Z") });
  const t = await shop({ installedAt: at("2026-12-08T00:00:00Z"), currencyCode: "EUR" });
  const demo = await shop({ isDemo: true });
  await dispute(s.id, { status: "WON", amountCents: 5000, evidenceSentOn: at("2026-07-01T00:00:00Z") });
  await dispute(t.id, { status: "WON", amountCents: 2500, evidenceSentOn: at("2026-12-09T00:00:00Z") });
  await dispute(t.id, { status: "WON", amountCents: 7000, currencyCode: "EUR", evidenceSentOn: at("2026-12-09T00:00:00Z") });
  await dispute(s.id, { status: "LOST", amountCents: 900 }); // expired unanswered
  await dispute(s.id, { status: "NEEDS_RESPONSE", evidenceDueBy: at("2026-12-01T00:00:00Z") }); // past due, unanswered
  await dispute(s.id, { status: "NEEDS_RESPONSE", evidenceDueBy: at("2026-12-20T00:00:00Z") }); // still open: neither
  await dispute(s.id, { status: "LOST", evidenceSentOn: at("2026-08-01T00:00:00Z") }); // answered, lost
  await dispute(demo.id, { status: "WON", amountCents: 99_999, evidenceSentOn: at("2026-12-09T00:00:00Z") });
  await dispute(demo.id, { status: "LOST" });

  const { totals } = await appFunnelReport(NOW);
  expect(totals.recovered).toEqual([
    { currencyCode: "USD", cents: 7500, disputes: 2 },
    { currencyCode: "EUR", cents: 7000, disputes: 1 },
  ]);
  expect(totals.answered).toBe(4);
  expect(totals.expiredUnanswered).toBe(2);
  expect(totals.shops).toBe(2);
});

it("serves the app funnel next to the unchanged demo counts, and CSV, behind CRON_SECRET", async () => {
  expect(((await opsLoader(args(get("/ops/funnel?format=csv")))) as Response).status).toBe(404);
  process.env.CRON_SECRET = "s3cret-value";
  expect(((await opsLoader(args(get("/ops/funnel")))) as Response).status).toBe(401);
  expect(((await opsLoader(args(get("/ops/funnel?format=csv", { Authorization: "Bearer nope" })))) as Response).status).toBe(401);

  await track("demo_opened");
  await shop({ installedAt: new Date(), lastSyncedAt: new Date() });
  const auth = { Authorization: "Bearer s3cret-value" };
  const res = (await opsLoader(args(get("/ops/funnel", auth)))) as Response;
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.totals).toEqual({ demo_opened: 1, demo_submitted: 0, demo_install_clicked: 0, install_submitted: 0 });
  expect(body.days).toBe(30);
  expect(Object.keys(body.perDay)).toEqual(["demo_opened", "demo_submitted", "demo_install_clicked", "install_submitted"]);
  expect(body.app.cohorts).toHaveLength(12);
  expect(body.app.cohorts[11]).toMatchObject({ installed: 1, synced: 1 });
  expect(body.app.note).toBeTruthy();

  const csv = (await opsLoader(args(get("/ops/funnel?format=csv", auth)))) as Response;
  expect(csv.status).toBe(200);
  expect(csv.headers.get("Content-Type")).toMatch(/^text\/csv/);
  const lines = (await csv.text()).trim().split("\n");
  expect(lines).toHaveLength(13);
  expect(lines[12]).toMatch(/^\d{4}-\d{2}-\d{2},1,1,/);
});
