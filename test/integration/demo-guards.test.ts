// Keep what one visitor can do to their demo store bounded.
import { beforeEach, expect, it } from "vitest";
import { demoLimits, MAX_SIMULATED_DISPUTES, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { action as disputeAction } from "../../app/routes/demo.disputes.$id";
import { action as simulate, backTo } from "../../app/routes/demo.simulate";
import { action as billing } from "../../app/routes/demo.billing";
import { prisma, resetDb } from "../helpers/db";

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});

const post = (url: string, fields: Record<string, string>) =>
  new Request(`http://app.test${url}`, {
    method: "POST",
    body: new URLSearchParams(fields),
    headers: { Cookie: "sp_demo=0123456789abcdef0123456789abcdef" },
  });
/** Actions return data(result, {headers}); the result is under `.data`. */
const result = (r: unknown) => (r as { data: unknown }).data;
const run = <R,>(fn: (args: Parameters<typeof simulate>[0]) => Promise<R>, url: string, fields: Record<string, string>) =>
  fn({ request: post(url, fields), params: {}, context: {} } as Parameters<typeof simulate>[0]);

it("stops adding disputes at the cap and says so, without wiping the visitor's store", async () => {
  for (let i = 0; i < MAX_SIMULATED_DISPUTES; i++) await run(simulate, "/demo/simulate", { intent: "new_dispute" });
  expect(await prisma.dispute.count()).toBe(10 + MAX_SIMULATED_DISPUTES);
  const res = (await run(simulate, "/demo/simulate", { intent: "new_dispute", back: "/demo/settings" })) as Response;
  expect(res.status).toBe(302);
  expect(res.headers.get("Location")).toBe("/demo/settings?notice=full");
  expect(await prisma.dispute.count()).toBe(10 + MAX_SIMULATED_DISPUTES);
  expect(await prisma.shop.count()).toBe(1);
}, 120_000);

it("'the bank decides' with nothing submitted stays put with a note", async () => {
  const res = (await run(simulate, "/demo/simulate", { intent: "decide", back: "/demo?tab=open" })) as Response;
  expect(res.headers.get("Location")).toBe("/demo?tab=open&notice=nothing_submitted");
}, 60_000);

it("only goes back to demo pages, and never puts raw newlines or non-Latin-1 in Location", async () => {
  expect(backTo("/demo/settings?x=1#a")).toBe("/demo/settings?x=1#a");
  expect(backTo("//evil.example/demo")).toBe("/demo");
  expect(backTo("/\\evil.example")).toBe("/demo");
  expect(backTo("https://evil.example/demo")).toBe("/demo");
  expect(backTo("/demonstrate")).toBe("/demo");
  expect(backTo("/demo?q=a\r\nSet-Cookie: x=1")).not.toMatch(/[\r\n]/);
  expect(backTo("/demo?q=日本")).toBe("/demo?q=%E6%97%A5%E6%9C%AC");
  const res = (await run(simulate, "/demo/simulate", { intent: "hide_tour", back: "/demo?q=日本\n" })) as Response;
  expect(res.status).toBe(302);
});

it("caps the draft versions a demo store can hold", async () => {
  const saved = demoLimits.maxDrafts;
  try {
    await run(simulate, "/demo/simulate", { intent: "new_dispute" });
    const drafts = await prisma.evidenceDraft.count();
    demoLimits.maxDrafts = drafts;
    const id = (await prisma.dispute.findFirstOrThrow({ where: { status: "NEEDS_RESPONSE" } })).id;
    const r = await disputeAction({ request: post(`/demo/disputes/${id}`, { intent: "draft" }), params: { id }, context: {} } as never);
    expect(result(r)).toMatchObject({ ok: false, error: expect.stringMatching(/Start over/) });
    expect(await prisma.evidenceDraft.count()).toBe(drafts);
  } finally {
    demoLimits.maxDrafts = saved;
  }
}, 60_000);

it("won't store an inherited property name as the demo's plan", async () => {
  for (const plan of ["constructor", "toString", "__proto__"]) {
    expect(result(await run(billing, "/demo/billing", { plan }))).toMatchObject({ ok: false });
  }
  expect((await prisma.shop.findFirstOrThrow()).plan).toBe("growth");
  expect(result(await run(billing, "/demo/billing", { plan: "pro" }))).toMatchObject({ ok: true });
}, 60_000);

it("a browser's first page sets the cookie with a redirect, so one visit seeds one store", async () => {
  const { loader: layout } = await import("../../app/routes/demo");
  const { loader: inbox } = await import("../../app/routes/demo._index");
  const page = (url: string, cookie?: string) =>
    new Request(`http://app.test${url}`, {
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 Firefox", ...(cookie ? { Cookie: cookie } : {}) },
    });
  const call = async (fn: (args: never) => Promise<unknown>, request: Request) => {
    try {
      return await fn({ request, params: {}, context: {} } as never);
    } catch (thrown) {
      return thrown;
    }
  };
  // Layout and page loaders get separate Request objects, as React Router hands them out.
  const [a, b] = (await Promise.all([call(layout, page("/demo?from=guide")), call(inbox, page("/demo?from=guide"))])) as Response[];
  expect(a.status).toBe(302);
  expect(b.status).toBe(302);
  expect(await prisma.shop.count()).toBe(0);
  const location = a.headers.get("Location")!;
  expect(location).toMatch(/^\/demo\?from=guide&sp_c=\d+$/);
  const cookie = a.headers.get("Set-Cookie")!.split(";")[0];

  await Promise.all([call(layout, page(location, cookie)), call(inbox, page(location, cookie))]);
  expect(await prisma.shop.count()).toBe(1);
  const opened = await prisma.funnelEvent.findMany({ where: { kind: "demo_opened" } });
  expect(opened.map((e) => e.meta)).toEqual([JSON.stringify({ from: "guide" })]);

  // Came back without the cookie (cookies off): the read-only shared store, not a new one each time.
  await call(layout, page(location));
  expect(await prisma.shop.count({ where: { domain: { contains: "crawler" } } })).toBe(1);
  expect(await prisma.shop.count()).toBe(2);
}, 60_000);
