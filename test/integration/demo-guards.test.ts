// Keep what one visitor can do to their demo store bounded.
import { beforeEach, expect, it } from "vitest";
import { MAX_SIMULATED_DISPUTES, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { action as simulate } from "../../app/routes/demo.simulate";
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

it("starts the demo over instead of growing without limit", async () => {
  for (let i = 0; i < MAX_SIMULATED_DISPUTES; i++) await run(simulate, "/demo/simulate", { intent: "new_dispute" });
  expect(await prisma.dispute.count()).toBe(10 + MAX_SIMULATED_DISPUTES);
  const res = (await run(simulate, "/demo/simulate", { intent: "new_dispute" })) as Response;
  expect(res.status).toBe(302);
  expect(await prisma.dispute.count()).toBe(11);
  expect(await prisma.shop.count()).toBe(1);
}, 120_000);

it("won't store an inherited property name as the demo's plan", async () => {
  for (const plan of ["constructor", "toString", "__proto__"]) {
    expect(result(await run(billing, "/demo/billing", { plan }))).toMatchObject({ ok: false });
  }
  expect((await prisma.shop.findFirstOrThrow()).plan).toBe("growth");
  expect(result(await run(billing, "/demo/billing", { plan: "pro" }))).toMatchObject({ ok: true });
}, 60_000);
