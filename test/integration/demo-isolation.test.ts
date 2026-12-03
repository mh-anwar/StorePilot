// Every demo visitor gets their own store: what one does never shows up for another.
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  demoContext,
  demoHeaders,
  demoIdFor,
  demoLimits,
  demoStoreCount,
  resetAllDemoStores,
  simulateNewDispute,
  sweepDemoStores,
} from "../../app/lib/demo/demo.server";
import type { MockShopifyAdmin } from "../../app/lib/demo/mock-admin";
import { demoShopDomain } from "../../app/lib/demo/visitor";
import { sendToShopify } from "../../app/lib/disputes/pack.server";
import { draftView, latestDraft } from "../../app/lib/disputes/records.server";
import { ensureShop } from "../../app/lib/shop.server";
import { action as billing } from "../../app/routes/demo.billing";
import { action as simulate } from "../../app/routes/demo.simulate";
import { loader as layout } from "../../app/routes/demo";
import { loader as inbox } from "../../app/routes/demo._index";
import { prisma, resetDb } from "../helpers/db";

const A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const defaults = { ...demoLimits };

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});
afterEach(() => {
  Object.assign(demoLimits, defaults);
});

const get = (id?: string, init: { userAgent?: string } = {}) =>
  new Request("http://app.test/demo", {
    headers: {
      ...(id ? { Cookie: `sp_demo=${id}` } : {}),
      ...(init.userAgent ? { "User-Agent": init.userAgent } : {}),
    },
  });
const post = (url: string, id: string, fields: Record<string, string>) =>
  new Request(`http://app.test${url}`, { method: "POST", body: new URLSearchParams(fields), headers: { Cookie: `sp_demo=${id}` } });
type Args = Parameters<typeof simulate>[0];
const args = (request: Request) => ({ request, params: {}, context: {} }) as Args;
const shopOf = (id: string) => prisma.shop.findUniqueOrThrow({ where: { domain: demoShopDomain(id) } });
const registry = () =>
  (globalThis as unknown as { __storepilotDemoStores: { stores: Map<string, { lastSeen: number }> } }).__storepilotDemoStores;

it("gives two visitors independent stores: plans, simulations and resets stay put", async () => {
  const [a, b] = await Promise.all([demoContext(get(A)), demoContext(get(B))]);
  expect(a.shop.id).not.toBe(b.shop.id);
  expect(a.admin).not.toBe(b.admin);
  expect(a.shop.domain).toBe(demoShopDomain(A));

  await billing(args(post("/demo/billing", A, { plan: "pro" })));
  await prisma.shop.update({ where: { id: b.shop.id }, data: { minFightAmountCents: 9900 } });
  await simulate(args(post("/demo/simulate", A, { intent: "new_dispute" })));

  expect((await shopOf(A)).plan).toBe("pro");
  expect((await shopOf(B)).plan).toBe("growth");
  expect(await prisma.dispute.count({ where: { shopId: a.shop.id } })).toBe(11);
  expect(await prisma.dispute.count({ where: { shopId: b.shop.id } })).toBe(10);

  // A resets: A starts over, B keeps its store and its change.
  await simulate(args(post("/demo/simulate", A, { intent: "reset" })));
  const a2 = await demoContext(get(A));
  expect(a2.shop.id).not.toBe(a.shop.id);
  expect(a2.shop.plan).toBe("growth");
  expect(await prisma.dispute.count({ where: { shopId: a2.shop.id } })).toBe(10);
  const b2 = await demoContext(get(B));
  expect(b2.shop.id).toBe(b.shop.id);
  expect(b2.shop.minFightAmountCents).toBe(9900);
}, 120_000);

it("keeps mock Shopify state per store: A submitting doesn't submit B's dispute", async () => {
  const a = await demoContext(get(A));
  const b = await demoContext(get(B));
  const [adminA, adminB] = [a.admin as MockShopifyAdmin, b.admin as MockShopifyAdmin];
  const id = await simulateNewDispute(a);
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id } });
  const { draftEvidence } = await import("../../app/lib/disputes/pack.server");
  await draftEvidence(a, id);
  await sendToShopify(a, id, draftView((await latestDraft(id))!).fields, { submit: true });
  expect(adminA.getDispute(row.shopifyId)?.status).toBe("UNDER_REVIEW");
  // B never saw this dispute arrive, and none of B's evidence was touched.
  expect(adminB.getDispute(row.shopifyId)).toBeUndefined();
  expect([...adminB.evidence.values()].every((e) => Object.keys(e.input).length === 0)).toBe(true);
}, 120_000);

it("gives a new visitor one id across the loaders of a request, and sets the cookie", async () => {
  const request = get();
  const [l, i] = (await Promise.all([layout(args(request)), inbox(args(request))])) as Array<{
    init: { headers: Headers };
  }>;
  const id = demoIdFor(request);
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  const cookie = new Headers(l.init.headers).get("Set-Cookie")!;
  expect(cookie).toContain(`sp_demo=${id}`);
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");
  expect(new Headers(i.init.headers).get("Set-Cookie")).toBe(cookie);
  expect(await prisma.shop.count({ where: { isDemo: true } })).toBe(1);

  // Coming back with the cookie: same store, no new cookie.
  const again = get(id);
  expect((await demoContext(again)).shop.domain).toBe(demoShopDomain(id));
  expect(demoHeaders(again).get("Set-Cookie")).toBeNull();
  expect(await prisma.shop.count({ where: { isDemo: true } })).toBe(1);
}, 120_000);

it("ignores a malformed cookie and hands out a fresh id", async () => {
  const request = new Request("http://app.test/demo", { headers: { Cookie: "sp_demo=../../evil" } });
  const id = demoIdFor(request);
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  expect(demoHeaders(request).get("Set-Cookie")).toContain(id);
});

it("sends crawlers without cookies to one shared store", async () => {
  const ua = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  const [x, y] = [await demoContext(get(undefined, { userAgent: ua })), await demoContext(get(undefined, { userAgent: ua }))];
  expect(x.shop.id).toBe(y.shop.id);
  expect(demoHeaders(get(undefined, { userAgent: ua })).get("Set-Cookie")).toBeNull();
  expect(await prisma.shop.count({ where: { isDemo: true } })).toBe(1);
}, 120_000);

it("refuses writes to the shared crawler store", async () => {
  const ua = "curl-bot/1.0";
  const crawler = await demoContext(get(undefined, { userAgent: ua }));
  const write = new Request("http://app.test/demo/billing", {
    method: "POST",
    body: new URLSearchParams({ plan: "pro" }),
    headers: { "User-Agent": ua },
  });
  const refused = await billing(args(write)).then(
    () => null,
    (e: unknown) => e,
  );
  expect(refused).toBeInstanceOf(Response);
  expect((refused as Response).status).toBe(403);
  const reset = new Request("http://app.test/demo/simulate", {
    method: "POST",
    body: new URLSearchParams({ intent: "reset" }),
    headers: { "User-Agent": ua },
  });
  await expect(simulate(args(reset))).rejects.toBeInstanceOf(Response);
  expect((await prisma.shop.findUniqueOrThrow({ where: { id: crawler.shop.id } })).plan).toBe(crawler.shop.plan);
}, 120_000);

it("sweeps idle and orphaned demo stores, and never a real shop", async () => {
  const real = await ensureShop("juniper-trail.myshopify.com");
  const a = await demoContext(get(A));
  const b = await demoContext(get(B));
  // A demo row with no live store: the old shared demo store, or one left by a restart.
  await prisma.shop.create({ data: { domain: "storepilot-demo.myshopify.com", isDemo: true } });

  const now = Date.now();
  registry().stores.get(A)!.lastSeen = now - demoLimits.idleTtlMs - 1000;
  expect(await sweepDemoStores(now)).toBe(2);

  expect(await prisma.shop.findUnique({ where: { id: a.shop.id } })).toBeNull();
  expect(await prisma.dispute.count({ where: { shopId: a.shop.id } })).toBe(0);
  expect(await prisma.shop.findUnique({ where: { id: b.shop.id } })).not.toBeNull();
  expect(await prisma.shop.findUnique({ where: { id: real.id } })).not.toBeNull();
  expect(demoStoreCount()).toBe(1);

  // Everything idle: still only demo shops go.
  expect(await sweepDemoStores(now + demoLimits.idleTtlMs + 60_000)).toBe(1);
  expect(await prisma.shop.count()).toBe(1);
  expect((await prisma.shop.findFirstOrThrow()).id).toBe(real.id);

  // A swept visitor coming back gets a fresh store.
  const a2 = await demoContext(get(A));
  expect(a2.shop.id).not.toBe(a.shop.id);
  expect(await prisma.dispute.count({ where: { shopId: a2.shop.id } })).toBe(10);
}, 120_000);

it("won't let a real install take a demo domain", async () => {
  await expect(ensureShop(demoShopDomain(A))).rejects.toThrow(/Reserved/);
});

it("recycles the least recently used store past the cap", async () => {
  demoLimits.maxStores = 2;
  const C = "cccccccccccccccccccccccccccccccc";
  const a = await demoContext(get(A));
  const b = await demoContext(get(B));
  registry().stores.get(A)!.lastSeen -= 10_000; // A is the least recently used
  await demoContext(get(C));
  expect(demoStoreCount()).toBe(2);
  expect(await prisma.shop.findUnique({ where: { id: a.shop.id } })).toBeNull();
  expect(await prisma.shop.findUnique({ where: { id: b.shop.id } })).not.toBeNull();
  expect(await prisma.shop.count({ where: { isDemo: true } })).toBe(2);
}, 120_000);

it("refuses to seed more than the per-minute limit of new stores", async () => {
  demoLimits.newPerMinute = 1;
  await demoContext(get(A));
  const refused = await demoContext(get(B)).catch((e: unknown) => e);
  expect(refused).toBeInstanceOf(Response);
  expect((refused as Response).status).toBe(503);
  // An existing visitor is unaffected.
  expect((await demoContext(get(A))).shop.domain).toBe(demoShopDomain(A));
  expect(await prisma.shop.count({ where: { isDemo: true } })).toBe(1);
}, 120_000);
