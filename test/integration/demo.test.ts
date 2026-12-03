import { beforeEach, expect, it } from "vitest";
import { demoContext, resetAllDemoStores, simulateBankDecisions, simulateNewDispute } from "../../app/lib/demo/demo.server";
import { demoShopDomain } from "../../app/lib/demo/visitor";
import { sendToShopify } from "../../app/lib/disputes/pack.server";
import { draftView, latestDraft } from "../../app/lib/disputes/records.server";
import { prisma, resetDb } from "../helpers/db";

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
});

const VISITOR = "0123456789abcdef0123456789abcdef";
/** A request from a visitor whose sp_demo cookie is VISITOR. */
const visit = () => new Request("http://app.test/demo", { headers: { Cookie: `sp_demo=${VISITOR}` } });

it("seeds a lived-in demo store once, even with concurrent first requests", async () => {
  const [a, b] = await Promise.all([demoContext(visit()), demoContext(visit())]);
  expect(a.shop.id).toBe(b.shop.id);
  expect(a.shop.isDemo).toBe(true);
  expect(await prisma.dispute.count()).toBe(10);
  expect(await prisma.dispute.count({ where: { score: { not: null } } })).toBe(8);
  expect(await prisma.evidenceDraft.count()).toBe(2);
});

it("never calls Claude in the demo unless DEMO_AI=on", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-test-not-used";
  try {
    await demoContext(visit());
    const drafts = await prisma.evidenceDraft.findMany();
    expect(drafts.every((d) => d.source === "TEMPLATE")).toBe(true);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

it("plays a full loop: new dispute, submit, bank decides", async () => {
  const ctx = await demoContext(visit());
  const id = await simulateNewDispute(ctx);
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id } });
  expect(row.status).toBe("NEEDS_RESPONSE");

  const { draftEvidence } = await import("../../app/lib/disputes/pack.server");
  await draftEvidence(ctx, id);
  const fields = draftView((await latestDraft(id))!).fields;
  await sendToShopify(ctx, id, fields, { submit: true });
  expect(await simulateBankDecisions(ctx)).toBe(1);
  const decided = await prisma.dispute.findUniqueOrThrow({ where: { id } });
  expect(decided.status).toBe("WON");
});

it("recovers when the process restarted but old demo rows are still in the database", async () => {
  await prisma.shop.create({ data: { domain: demoShopDomain(VISITOR), isDemo: true } });
  (globalThis as { __storepilotDemoStores?: unknown }).__storepilotDemoStores = undefined;
  const ctxs = await Promise.all([demoContext(visit()), demoContext(visit()), demoContext(visit())]);
  expect(new Set(ctxs.map((c) => c.shop.id)).size).toBe(1);
  expect(await prisma.dispute.count()).toBe(10);
});
