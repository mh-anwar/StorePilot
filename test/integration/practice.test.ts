// Practice mode (/app/practice): a sample store per installed shop, inside the
// embedded app. It must never leak into the real shop: stats, pack allowance,
// CSV, emails and the demo funnel all stay as if practice never happened, and
// the shop's real Admin API is never called.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { graphql } = vi.hoisted(() => ({
  graphql: vi.fn(async () => {
    throw new Error("practice must never call the shop's real Admin API");
  }),
}));

// The admin session names the shop from a test header; no header, no session.
vi.mock("../../app/shopify.server", () => ({
  shopifyConfigured: false,
  authenticate: {
    admin: vi.fn(async (request: Request) => {
      const shop = request.headers.get("X-Test-Shop");
      if (!shop) throw new Response("Unauthorized", { status: 401 });
      return {
        admin: { graphql },
        session: { shop },
        billing: {},
        redirect: (url: string) => new Response(null, { status: 302, headers: { Location: url } }),
      };
    }),
  },
}));

import { runDeadlineAlerts } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { runMonthlySummaries } from "../../app/lib/alerts/summary.server";
import { runWelcomeEmails } from "../../app/lib/alerts/welcome.server";
import type { StoreContext } from "../../app/lib/context.server";
import {
  demoContext,
  practiceContext,
  practiceKeyFor,
  practiceShopDomain,
  resetAllDemoStores,
  sweepDemoStores,
} from "../../app/lib/demo/demo.server";
import { canBuildPack } from "../../app/lib/disputes/records.server";
import { disputesCsvExport, inboxLoader } from "../../app/lib/handlers.server";
import { ensureShop } from "../../app/lib/shop.server";
import { loader as layout } from "../../app/routes/app.practice";
import { loader as splat } from "../../app/routes/app.practice.$";
import { action as inboxAction, loader as inbox } from "../../app/routes/app.practice._index";
import { action as detailAction, loader as detail } from "../../app/routes/app.practice.disputes.$id";
import { loader as practiceCsv } from "../../app/routes/app.practice.disputes[.]csv";
import { action as simulate } from "../../app/routes/app.practice.simulate";
import { loader as realCsv } from "../../app/routes/app.disputes[.]csv";
import { prisma, resetDb } from "../helpers/db";

const A = "alpine-goods.myshopify.com";
const B = "bayside-books.myshopify.com";

let outbox: EmailMessage[] = [];
beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
  graphql.mockClear();
  outbox = [];
  setEmailTransport(async (m) => {
    outbox.push(m);
    return { sent: true, id: `msg-${outbox.length}` };
  });
});
afterEach(() => {
  setEmailTransport(null);
  delete process.env.DEMO_MODE;
});

const req = (shop: string | null, path: string, fields?: Record<string, string>) =>
  new Request(`http://app.test${path}`, {
    method: fields ? "POST" : "GET",
    headers: shop ? { "X-Test-Shop": shop } : {},
    body: fields ? new URLSearchParams(fields) : undefined,
  });
type Args = { request: Request; params: Record<string, string>; context: object };
const args = (request: Request, params: Record<string, string> = {}) => ({ request, params, context: {} }) as Args as never;

/** Runs a loader/action, turning a thrown redirect into its Location. */
async function call<T>(fn: (a: never) => Promise<T> | T, request: Request, params?: Record<string, string>) {
  try {
    return await fn(args(request, params));
  } catch (thrown) {
    if (thrown instanceof Response && thrown.status >= 300 && thrown.status < 400) return thrown as unknown as T;
    throw thrown;
  }
}

/** A freshly installed real shop with no disputes, like most installs. */
async function realShop(domain: string) {
  const shop = await ensureShop(domain);
  return prisma.shop.update({
    where: { id: shop.id },
    data: { name: "Real store", email: `owner@${domain}`, lastSyncedAt: new Date(), plan: "free" },
  });
}
const realCtx = async (domain: string): Promise<StoreContext> => ({
  shop: await prisma.shop.findUniqueOrThrow({ where: { domain } }),
  admin: null as never,
  actor: "staff",
  isDemo: false,
});

it("needs the admin session and keys the store by the shop: stable per shop, one per shop", async () => {
  await realShop(A);
  await realShop(B);
  await expect(layout(args(req(null, "/app/practice")))).rejects.toMatchObject({ status: 401 });

  await layout(args(req(A, "/app/practice")));
  const a1 = await practiceContext(A);
  const a2 = await practiceContext(A.toUpperCase());
  const b = await practiceContext(B);
  expect(a1.shop.id).toBe(a2.shop.id);
  expect(b.shop.id).not.toBe(a1.shop.id);
  expect(a1.isDemo).toBe(true);
  expect(a1.shop.isDemo).toBe(true);
  expect(a1.shop.domain).toBe(practiceShopDomain(A));
  expect(a1.shop.domain).toMatch(/^practice-[0-9a-f]{32}\.storepilot\.local$/);
  // The real domain isn't stored in the practice row.
  expect(a1.shop.domain).not.toContain("alpine");
  expect(practiceKeyFor(A)).not.toBe(practiceKeyFor(B));
  // A real store can never claim a practice domain.
  await expect(ensureShop(a1.shop.domain)).rejects.toThrow(/Reserved/);

  // Seeded from the same fixtures as the public demo, lived in.
  expect(await prisma.dispute.count({ where: { shopId: a1.shop.id } })).toBe(10);
  expect(await prisma.evidenceDraft.count({ where: { dispute: { shopId: a1.shop.id } } })).toBe(2);
  expect(graphql).not.toHaveBeenCalled();
});

it("runs the whole loop on sample data and leaves the real shop untouched", async () => {
  await realShop(A);
  const page = await call(inbox, req(A, "/app/practice"));
  expect(page.isDemo).toBe(true);
  expect(page.rows.length).toBeGreaterThan(0);
  const id = page.firstDispute!.id;

  const view = await call(detail, req(A, `/app/practice/disputes/${id}`), { id });
  expect(view.isDemo).toBe(true);
  expect(await call(detailAction, req(A, `/app/practice/disputes/${id}`, { intent: "prepare" }), { id })).toMatchObject({ ok: true });
  expect(await call(detailAction, req(A, `/app/practice/disputes/${id}`, { intent: "submit" }), { id })).toMatchObject({ ok: true });
  expect(await call(inboxAction, req(A, "/app/practice?index", { intent: "sync" }))).toMatchObject({ ok: true });

  const arrived = (await call(simulate, req(A, "/app/practice/simulate", { intent: "new_dispute" }))) as Response;
  expect(arrived.headers.get("Location")).toMatch(/^\/app\/practice\/disputes\//);
  const decided = (await call(simulate, req(A, "/app/practice/simulate", { intent: "decide" }))) as Response;
  expect(decided.headers.get("Location")).toBe("/app/practice?tab=closed");
  const practice = await practiceContext(A);
  const after = await prisma.dispute.findUniqueOrThrow({ where: { id } });
  expect(["WON", "LOST"]).toContain(after.status);
  expect(after.shopId).toBe(practice.shop.id);

  // The practice CSV has the sample disputes.
  const csv = await (await practiceCsv(args(req(A, "/app/practice/disputes.csv")))).text();
  const sample = await prisma.dispute.findMany({ where: { shopId: practice.shop.id }, select: { orderName: true } });
  expect(sample.length).toBe(11); // 10 seeded + 1 simulated
  for (const d of sample) if (d.orderName) expect(csv).toContain(d.orderName);

  // The real shop: no disputes, no activity, no packs used, an empty CSV, no funnel rows.
  const real = await realCtx(A);
  const stats = await inboxLoader(real, req(A, "/app"));
  expect(stats.stats.total).toBe(0);
  expect(stats.rows).toEqual([]);
  expect(stats.activity).toEqual([]);
  expect(stats.firstDispute).toBeNull();
  expect((await canBuildPack(real.shop)).used).toBe(0);
  expect(await prisma.usageCounter.count({ where: { shopId: real.shop.id } })).toBe(0);
  expect(await prisma.activity.count({ where: { shopId: real.shop.id } })).toBe(0);
  const realCsvText = await (await realCsv(args(req(A, "/app/disputes.csv")))).text();
  expect(realCsvText.trim().split("\n").length).toBe(1);
  expect(await (await disputesCsvExport(real, req(A, "/app/disputes.csv"))).text()).toBe(realCsvText);
  expect(await prisma.funnelEvent.count()).toBe(0);
  expect(graphql).not.toHaveBeenCalled();
});

it("sends no email about the practice store", async () => {
  await realShop(A);
  const practice = await practiceContext(A);
  // Give the practice store everything that would trigger mail on a real one.
  await prisma.shop.update({
    where: { id: practice.shop.id },
    data: { email: "practice-owner@example.com", deadlineAlerts: true, monthlySummary: true, lastSyncedAt: new Date(), installedAt: new Date(Date.UTC(2020, 0, 1)) },
  });
  await prisma.dispute.updateMany({ where: { shopId: practice.shop.id }, data: { alertStage: null } });

  await runDeadlineAlerts();
  await runMonthlySummaries();
  await runWelcomeEmails();

  expect(outbox.some((m) => m.to === "practice-owner@example.com")).toBe(false);
  expect(outbox.some((m) => m.text.includes(practice.shop.domain))).toBe(false);
  // The jobs did run: the real shop got its welcome email, about its own empty store.
  expect(outbox.map((m) => m.to)).toEqual([`owner@${A}`]);
  const orders = await prisma.dispute.findMany({ where: { shopId: practice.shop.id }, select: { orderName: true } });
  for (const m of outbox) for (const o of orders) expect(m.text).not.toContain(o.orderName);
});

it("resets only your own practice store", async () => {
  await realShop(A);
  await realShop(B);
  const a = await practiceContext(A);
  const b = await practiceContext(B);
  await prisma.shop.update({ where: { id: b.shop.id }, data: { minFightAmountCents: 9900 } });

  const res = (await call(simulate, req(A, "/app/practice/simulate", { intent: "reset" }))) as Response;
  expect(res.headers.get("Location")).toBe("/app/practice");
  const a2 = await practiceContext(A);
  const b2 = await practiceContext(B);
  expect(a2.shop.id).not.toBe(a.shop.id);
  expect(b2.shop.id).toBe(b.shop.id);
  expect(b2.shop.minFightAmountCents).toBe(9900);
  // The real shops are still there, untouched.
  expect(await prisma.shop.count({ where: { domain: { in: [A, B] } } })).toBe(2);
}, 120_000);

it("is swept like the other demo stores and works with the public demo off", async () => {
  await realShop(A);
  process.env.DEMO_MODE = "off";
  const a = await practiceContext(A);
  expect(() => demoContext(new Request("http://app.test/demo"))).toThrow(); // the public demo is off

  // Idle past the TTL: swept. Real shops are never swept.
  expect(await sweepDemoStores(Date.now() + 2 * 24 * 60 * 60 * 1000)).toBe(1);
  expect(await prisma.shop.count({ where: { id: a.shop.id } })).toBe(0);
  expect(await prisma.shop.count({ where: { domain: A } })).toBe(1);
  // The next visit seeds a fresh one.
  const again = await practiceContext(A);
  expect(again.shop.id).not.toBe(a.shop.id);
});

it("sends practice links to settings and plans to the real pages, and old ids back to the practice inbox", async () => {
  await realShop(A);
  const settings = (await call(splat, req(A, "/app/practice/settings"), { "*": "settings" })) as Response;
  expect(settings.headers.get("Location")).toBe("/app/settings");
  const billing = (await call(splat, req(A, "/app/practice/billing"), { "*": "billing" })) as Response;
  expect(billing.headers.get("Location")).toBe("/app/billing");
  const other = (await call(splat, req(A, "/app/practice/nope"), { "*": "nope" })) as Response;
  expect(other.headers.get("Location")).toBe("/app/practice");

  // Another shop's practice dispute is not found here: back to your own practice inbox.
  await realShop(B);
  const bDispute = await prisma.dispute.findFirstOrThrow({ where: { shopId: (await practiceContext(B)).shop.id } });
  const gone = (await call(detail, req(A, `/app/practice/disputes/${bDispute.id}?shop=${A}&host=abc`), { id: bDispute.id })) as unknown as Response;
  expect(gone.headers.get("Location")).toBe(`/app/practice?shop=${A}&host=abc`);
  const refused = await call(detailAction, req(A, `/app/practice/disputes/${bDispute.id}`, { intent: "accept" }), { id: bDispute.id });
  expect(refused).toMatchObject({ ok: false });
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id: bDispute.id } })).decision).toBe(bDispute.decision);
});
