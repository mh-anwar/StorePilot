// The database claim that keeps a double Submit (or Save to Shopify) from
// sending evidence twice, even when the two requests land on two app
// instances during a deploy.
import { beforeEach, expect, it } from "vitest";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { draftEvidence } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { detailAction, SUBMIT_CLAIM_TTL_MS, submitClaimName } from "../../app/lib/handlers.server";
import { acquireLease } from "../../app/lib/job-lock.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const BUSY = /still sending this dispute to Shopify/;

const post = (fields: Record<string, string>) =>
  new Request("http://app.test/x", { method: "POST", body: new URLSearchParams(fields) });

async function openDispute() {
  const ctx = await makeStore({ plan: "pro" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1044" } });
  await draftEvidence(ctx, d.id);
  return { ctx, d };
}

type Ctx = Awaited<ReturnType<typeof openDispute>>["ctx"];

const evidenceCalls = (ctx: Ctx, submit?: boolean) =>
  ctx.admin.calls.filter(
    (c) =>
      c.operation === "StorePilotEvidenceUpdate" &&
      (submit === undefined || Boolean((c.variables.input as { submitEvidence?: boolean })?.submitEvidence) === submit),
  ).length;

/** An Admin client whose evidence update waits until `open()` is called, like a slow Shopify. */
function gatedAdmin(ctx: Ctx) {
  let open!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const inside = new Promise<void>((resolve) => (entered = resolve));
  const admin: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("disputeEvidenceUpdate")) {
        entered();
        await gate;
      }
      return ctx.admin.graphql<T>(q, v);
    },
  };
  return { admin, open, inside };
}

it("a second Submit on another instance is refused while the first is with Shopify, then sees it as submitted", async () => {
  const { ctx, d } = await openDispute();
  const slow = gatedAdmin(ctx);
  // Two instances: separate contexts (and processes, as far as the claim can tell), one Shopify.
  const instanceA = { ...ctx, admin: slow.admin };
  const instanceB = { ...ctx };

  const first = detailAction(instanceA, d.id, post({ intent: "submit", uncategorizedText: "Letter" }));
  await slow.inside; // A holds the claim and is waiting on Shopify.

  expect(await detailAction(instanceB, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toEqual({ ok: false, error: expect.stringMatching(BUSY) });
  expect(await detailAction(instanceB, d.id, post({ intent: "save_shopify", uncategorizedText: "Letter" }))).toMatchObject({ ok: false, error: expect.stringMatching(BUSY) });

  slow.open();
  expect(await first).toMatchObject({ ok: true, message: expect.stringMatching(/submitted/) });
  expect(await prisma.jobLock.count()).toBe(0); // released

  // Once it's in, a late second Submit is refused as already submitted.
  expect(await detailAction(instanceB, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toMatchObject({
    ok: false,
    error: expect.stringContaining("already submitted"),
  });
  expect(evidenceCalls(ctx, true)).toBe(1);
  expect(evidenceCalls(ctx)).toBe(1);
});

it("two Submits fired together send evidence once", async () => {
  const { ctx, d } = await openDispute();
  const results = await Promise.all([
    detailAction({ ...ctx }, d.id, post({ intent: "submit", uncategorizedText: "Letter" })),
    detailAction({ ...ctx }, d.id, post({ intent: "submit", uncategorizedText: "Letter" })),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ error: expect.stringMatching(/still sending|already submitted/) });
  expect(evidenceCalls(ctx, true)).toBe(1);
  expect((await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } })).evidenceSentOn).not.toBeNull();
});

it("refuses while another instance holds the claim, and retakes it once it has expired", async () => {
  const { ctx, d } = await openDispute();
  const other = await acquireLease(submitClaimName(d.id), { ttlMs: SUBMIT_CLAIM_TTL_MS, holder: "other-instance" });
  expect(other).not.toBeNull();
  expect(await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toMatchObject({ ok: false, error: expect.stringMatching(BUSY) });
  expect(evidenceCalls(ctx)).toBe(0);

  // The other instance crashed mid-send: its claim is past its expiry.
  await prisma.jobLock.update({ where: { name: submitClaimName(d.id) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect(await detailAction(ctx, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toMatchObject({ ok: true });
  expect(evidenceCalls(ctx, true)).toBe(1);
  expect(await prisma.jobLock.count()).toBe(0);
});

it("releases the claim when Shopify rejects the evidence", async () => {
  const { ctx, d } = await openDispute();
  const rejecting: AdminClient = {
    graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
      if (q.includes("disputeEvidenceUpdate")) {
        return { disputeEvidenceUpdate: { disputeEvidence: null, userErrors: [{ field: ["input"], message: "Nope" }] } } as T;
      }
      return ctx.admin.graphql<T>(q, v);
    },
  };
  expect(await detailAction({ ...ctx, admin: rejecting }, d.id, post({ intent: "submit", uncategorizedText: "Letter" }))).toMatchObject({
    ok: false,
    error: expect.stringMatching(/rejected/),
  });
  expect(await prisma.jobLock.count()).toBe(0);
  // Fixing it and trying again works straight away.
  expect(await detailAction(ctx, d.id, post({ intent: "save_shopify", uncategorizedText: "Letter" }))).toMatchObject({ ok: true });
});

it("doesn't claim anything for intents that don't write to Shopify", async () => {
  const { ctx, d } = await openDispute();
  await acquireLease(submitClaimName(d.id), { holder: "other-instance" });
  expect(await detailAction(ctx, d.id, post({ intent: "save", uncategorizedText: "Edited" }))).toMatchObject({ ok: true });
  expect(await detailAction(ctx, d.id, post({ intent: "fight" }))).toMatchObject({ ok: true });
});

it("checks the store before touching this dispute's submit or prepare claim", async () => {
  const { d } = await openDispute();
  const other = await makeStore({ plan: "pro", domain: "other-store.myshopify.com" });
  // Claims held: a request that reached for them first would answer "busy".
  await acquireLease(submitClaimName(d.id), { holder: "this-store" });
  await acquireLease(`prepare:${d.id}`, { holder: "this-store" });
  for (const intent of ["submit", "prepare"]) {
    expect(await detailAction(other, d.id, post({ intent, uncategorizedText: "Letter" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/doesn't exist in this store/),
    });
  }
});
