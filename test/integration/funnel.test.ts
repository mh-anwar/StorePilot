// Demo funnel counts (lib/funnel.server.ts), the guided tour's facts, links
// into the demo by reason, and the install redirect.
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  demoContext,
  demoTourFacts,
  resetAllDemoStores,
  simulateBankDecisions,
  trackInstallSubmitted,
} from "../../app/lib/demo/demo.server";
import { draftEvidence, sendToShopify } from "../../app/lib/disputes/pack.server";
import { draftView, latestDraft } from "../../app/lib/disputes/records.server";
import { funnelReport, track } from "../../app/lib/funnel.server";
import { loader as layoutLoader } from "../../app/routes/demo";
import { loader as inboxLoader } from "../../app/routes/demo._index";
import { loader as installLoader } from "../../app/routes/demo.install";
import { action as simulate } from "../../app/routes/demo.simulate";
import { loader as opsLoader } from "../../app/routes/ops.funnel";
import { prisma, resetDb } from "../helpers/db";

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});
afterEach(() => {
  delete process.env.CRON_SECRET;
  delete process.env.SHOPIFY_APP_STORE_URL;
});

const VISITOR = "0123456789abcdef0123456789abcdef";
const BOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1)";
const get = (url: string, headers: Record<string, string> = {}) => new Request(`http://app.test${url}`, { headers });
const asVisitor = (url: string) => get(url, { Cookie: `sp_demo=${VISITOR}` });
const args = (request: Request) => ({ request, params: {}, context: {} }) as never;
const events = (kind: string) => prisma.funnelEvent.findMany({ where: { kind } });

it("counts a first visit once per demo store, with no personal data", async () => {
  await demoContext(get("/demo?from=guide&reason=fraudulent"));
  await demoContext(asVisitor("/demo")); // a returning visitor (cookie) whose store is new
  await demoContext(asVisitor("/demo"));
  await demoContext(get("/demo", { "User-Agent": BOT_UA }));
  const opened = await events("demo_opened");
  expect(opened).toHaveLength(1);
  expect(opened[0].shopId).toBeTruthy();
  expect(JSON.parse(opened[0].meta!)).toEqual({ from: "guide" });
}, 60_000);

it("counts an unknown arrival source as no source", async () => {
  await demoContext(get("/demo?from=evil<script>"));
  expect((await events("demo_opened"))[0].meta).toBeNull();
}, 60_000);

it("counts submissions, not saves, and tracks the tour through the loop", async () => {
  const ctx = await demoContext(asVisitor("/demo"));
  const fresh = await demoTourFacts(ctx);
  expect(fresh).toMatchObject({ worked: false, edited: false, submitted: false, outcome: null });
  const urgent = await prisma.dispute.findUniqueOrThrow({ where: { id: fresh.urgentDisputeId! } });
  expect(urgent.status).toBe("NEEDS_RESPONSE");
  expect(urgent.recommendation).toBe("FIGHT");
  expect(fresh.urgentLabel).toBe(urgent.orderName);

  const id = urgent.id;
  if (!(await latestDraft(id))) await draftEvidence(ctx, id);
  const fields = draftView((await latestDraft(id))!).fields;
  await sendToShopify(ctx, id, fields, { submit: false });
  expect(await events("demo_submitted")).toHaveLength(0);
  expect(await demoTourFacts(ctx)).toMatchObject({ worked: true, edited: true, submitted: false });

  await sendToShopify(ctx, id, fields, { submit: true });
  const submitted = await events("demo_submitted");
  expect(submitted).toHaveLength(1);
  expect(submitted[0].shopId).toBe(ctx.shop.id);
  const afterSubmit = await demoTourFacts(ctx);
  expect(afterSubmit).toMatchObject({ submitted: true, outcome: null });
  expect(afterSubmit.urgentDisputeId).not.toBe(id);

  await simulateBankDecisions(ctx);
  expect((await demoTourFacts(ctx)).outcome).toBe("WON");
}, 60_000);

it("the layout leaves the tour out once the visitor closes it", async () => {
  const open = (await layoutLoader(args(asVisitor("/demo")))) as unknown as { data: { tour: unknown } };
  expect(open.data.tour).toMatchObject({ submitted: false });

  const res = (await simulate(
    args(
      new Request("http://app.test/demo/simulate", {
        method: "POST",
        body: new URLSearchParams({ intent: "hide_tour", back: "/demo/settings?x=1" }),
        headers: { Cookie: `sp_demo=${VISITOR}` },
      }),
    ),
  )) as Response;
  expect(res.status).toBe(302);
  expect(res.headers.get("Location")).toBe("/demo/settings?x=1");
  expect(res.headers.get("Set-Cookie")).toMatch(/^sp_tour=off;/);

  const closed = (await layoutLoader(args(get("/demo", { Cookie: `sp_demo=${VISITOR}; sp_tour=off` })))) as unknown as {
    data: { tour: unknown };
  };
  expect(closed.data.tour).toBeNull();
}, 60_000);

it("won't send the tour form anywhere outside the demo", async () => {
  for (const back of ["https://evil.example/", "//evil.example/demo", "/demox", "/app"]) {
    const res = (await simulate(
      args(new Request("http://app.test/demo/simulate", { method: "POST", body: new URLSearchParams({ intent: "show_tour", back }) })),
    )) as Response;
    expect(res.headers.get("Location")).toBe("/demo");
  }
});

it("opens the demo dispute for a reason or guide slug, else the inbox", async () => {
  const res = (await inboxLoader(args(asVisitor("/demo?from=guide&reason=duplicate-charge")))) as Response;
  expect(res.status).toBe(302);
  const id = res.headers.get("Location")!.replace("/demo/disputes/", "");
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id } })).reason).toBe("DUPLICATE");

  const inquiry = (await inboxLoader(args(asVisitor("/demo?reason=inquiry")))) as Response;
  const iid = inquiry.headers.get("Location")!.replace("/demo/disputes/", "");
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id: iid } })).type).toBe("INQUIRY");

  const none = await inboxLoader(args(asVisitor("/demo?reason=insufficient-funds")));
  expect(none).not.toBeInstanceOf(Response);
}, 60_000);

it("counts install clicks and redirects to the landing page or the listing", async () => {
  // Clicks come from the demo bar, so they carry the visitor's cookie (review-r4-install-clicks.test.ts).
  let res = (await installLoader(args(asVisitor("/demo/install?from=bar")))) as Response;
  expect(res.status).toBe(302);
  expect(res.headers.get("Location")).toBe("/?from=demo#install");

  process.env.SHOPIFY_APP_STORE_URL = "https://apps.shopify.com/storepilot";
  res = (await installLoader(args(asVisitor("/demo/install?from=somewhere")))) as Response;
  expect(res.headers.get("Location")).toBe("https://apps.shopify.com/storepilot");
  process.env.SHOPIFY_APP_STORE_URL = "javascript:alert(1)";
  res = (await installLoader(args(asVisitor("/demo/install")))) as Response;
  expect(res.headers.get("Location")).toBe("/?from=demo#install");

  await installLoader(args(get("/demo/install", { "User-Agent": BOT_UA, Cookie: `sp_demo=${VISITOR}` })));
  const clicks = await events("demo_install_clicked");
  expect(clicks).toHaveLength(3);
  expect(clicks.map((c) => c.meta).filter(Boolean)).toEqual([JSON.stringify({ from: "bar" })]);
  expect(clicks.every((c) => c.shopId === null)).toBe(true);
});

it("reports counts per kind per day behind CRON_SECRET", async () => {
  expect(((await opsLoader(args(get("/ops/funnel")))) as Response).status).toBe(404);
  process.env.CRON_SECRET = "s3cret-value";
  expect(((await opsLoader(args(get("/ops/funnel", { Authorization: "Bearer nope" })))) as Response).status).toBe(401);

  await track("demo_opened");
  await track("demo_opened");
  await track("demo_install_clicked");
  await prisma.funnelEvent.create({ data: { kind: "demo_opened", at: new Date(Date.now() - 40 * 86_400_000) } });
  const res = (await opsLoader(args(get("/ops/funnel", { Authorization: "Bearer s3cret-value" })))) as Response;
  expect(res.status).toBe(200);
  const body = await res.json();
  const today = new Date().toISOString().slice(0, 10);
  expect(body.totals).toEqual({ demo_opened: 2, demo_submitted: 0, demo_install_clicked: 1, install_submitted: 0 });
  expect(body.perDay.demo_opened).toEqual({ [today]: 2 });
  expect(body.days).toBe(30);
});

it("counts distinct demo visitors next to raw events, and splits each kind by source", async () => {
  // One visitor opens once, submits three times and clicks Install twice: a 100% funnel, not 300%.
  await track("demo_opened", { from: "guide" }, "shop-a");
  for (let i = 0; i < 3; i++) await track("demo_submitted", undefined, "shop-a");
  await track("demo_install_clicked", { from: "bar" }, "shop-a");
  await track("demo_install_clicked", { from: "tour" }, "shop-a");
  await track("demo_opened");
  const report = await funnelReport();
  expect(report.totals).toMatchObject({ demo_opened: 2, demo_submitted: 3, demo_install_clicked: 2 });
  expect(report.visitors).toMatchObject({ demo_opened: 2, demo_submitted: 1, demo_install_clicked: 1 });
  expect(report.bySource.demo_opened).toEqual({ guide: 1, direct: 1 });
  expect(report.bySource.demo_install_clicked).toEqual({ bar: 1, tour: 1 });
});

it("counts an install form submission with its source, joined to the visitor's demo store", async () => {
  const ctx = await demoContext(asVisitor("/demo"));
  await trackInstallSubmitted(asVisitor("/?index"), "demo");
  await trackInstallSubmitted(get("/?index"), "landing");
  await trackInstallSubmitted(get("/?index", { "User-Agent": BOT_UA }), "landing");
  const rows = await events("install_submitted");
  expect(rows.map((r) => [r.shopId, JSON.parse(r.meta!).from])).toEqual([
    [ctx.shop.id, "demo"],
    [null, "landing"],
  ]);
}, 60_000);

it("windows the report by UTC day", async () => {
  const now = new Date("2026-12-10T12:00:00Z");
  await prisma.funnelEvent.createMany({
    data: [
      { kind: "demo_submitted", at: new Date("2026-11-11T00:00:00Z") }, // first day of the window
      { kind: "demo_submitted", at: new Date("2026-11-10T23:59:59Z") }, // the day before
    ],
  });
  const report = await funnelReport(now);
  expect(report.since).toBe("2026-11-11");
  expect(report.perDay.demo_submitted).toEqual({ "2026-11-11": 1 });
});
