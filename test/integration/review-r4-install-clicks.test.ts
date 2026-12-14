// R4 review: /demo/install wrote a FunnelEvent row for every GET, with no
// cookie check and no limit. Prefetchers, link scanners and scripts inflated
// demo_install_clicked, and anyone could grow the table one row per request.
// Now only a demo visitor's click counts, and at most so many a minute.
import { afterEach, beforeEach, expect, it } from "vitest";
import { countsAsInstallClick, demoLimits, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { loader as installLoader } from "../../app/routes/demo.install";
import { prisma, resetDb } from "../helpers/db";

const VISITOR = "0123456789abcdef0123456789abcdef";
const COOKIE = { Cookie: `sp_demo=${VISITOR}` };
const get = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  new Request(`http://app.test${url}`, { headers, method });
const args = (request: Request) => ({ request, params: {}, context: {} }) as never;
const clicks = () => prisma.funnelEvent.findMany({ where: { kind: "demo_install_clicked" } });
const visit = async (request: Request) => (await installLoader(args(request))) as Response;

const saved = { ...demoLimits };
beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});
afterEach(() => {
  Object.assign(demoLimits, saved);
});

it("redirects everyone, but a request without the demo cookie adds no row", async () => {
  const cookies = ["", "other=1", "sp_demo=crawler", "sp_demo=not-an-id", `sp_demo=${VISITOR.toUpperCase()}`];
  for (const cookie of cookies) {
    const res = await visit(get("/demo/install?from=bar", cookie ? { Cookie: cookie } : {}));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/?from=demo#install");
  }
  expect(await clicks()).toHaveLength(0);
});

it("counts a demo visitor's click once, with only the fixed place word", async () => {
  await visit(get("/demo/install?from=tour", COOKIE));
  await visit(get("/demo/install?from=<script>", COOKIE));
  const rows = await clicks();
  expect(rows).toHaveLength(2);
  expect(rows.map((r) => r.meta)).toEqual([JSON.stringify({ from: "tour" }), null]);
  expect(rows.every((r) => r.shopId === null)).toBe(true);
});

it("doesn't count crawlers, prefetches or HEAD checks even with the cookie", async () => {
  await visit(get("/demo/install", { ...COOKIE, "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }));
  await visit(get("/demo/install", { ...COOKIE, "Sec-Purpose": "prefetch;prerender" }));
  await visit(get("/demo/install", { ...COOKIE, Purpose: "prefetch" }));
  const head = await visit(get("/demo/install", COOKIE, "HEAD"));
  expect(head.status).toBe(302);
  expect(await clicks()).toHaveLength(0);
});

it("stops counting past the per-minute cap and still redirects", async () => {
  demoLimits.installClicksPerMinute = 3;
  for (let i = 0; i < 10; i++) {
    const res = await visit(get("/demo/install?from=bar", COOKIE));
    expect(res.status).toBe(302);
  }
  expect(await clicks()).toHaveLength(3);
});

it("counts again once the minute has passed", () => {
  demoLimits.installClicksPerMinute = 2;
  const request = () => get("/demo/install", COOKIE);
  const t0 = 1_800_000_000_000;
  expect(countsAsInstallClick(request(), t0)).toBe(true);
  expect(countsAsInstallClick(request(), t0 + 1_000)).toBe(true);
  expect(countsAsInstallClick(request(), t0 + 2_000)).toBe(false);
  expect(countsAsInstallClick(request(), t0 + 59_000)).toBe(false);
  expect(countsAsInstallClick(request(), t0 + 61_500)).toBe(true);
});
