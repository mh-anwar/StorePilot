// Free's one free Claude draft (Shop.aiTrialUsedAt), with a stubbed Anthropic
// client: never the real API.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoContext, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { MODEL_GROWTH, MODEL_PRO, setAnthropicClient, type MessagesClient, type ModelDraft } from "../../app/lib/disputes/draft/ai.server";
import { draftEvidence } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import type { StoreContext } from "../../app/lib/context.server";
import { detailLoader } from "../../app/lib/handlers.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

const LETTER = "Please reverse this chargeback. The order was delivered to the cardholder.";
const parsed: ModelDraft = {
  rebuttalLetter: LETTER,
  accessActivityLog: null,
  refundPolicyDisclosure: null,
  refundRefusalExplanation: null,
  cancellationPolicyDisclosure: null,
  cancellationRebuttal: null,
  shippingAddress: null,
  merchantNotes: ["Attach the delivery photo."],
};
const ok = (model: string) => ({ stop_reason: "end_turn", model, parsed_output: parsed });

/** Stubs the Anthropic client; each call answers with what `answer` returns or throws. */
function stubClaude(answer: (request: { model: string }) => unknown = (r) => ok(r.model)) {
  const parse = vi.fn(async (request: { model: string }) => answer(request));
  setAnthropicClient({ beta: { messages: { parse } } } as unknown as MessagesClient);
  return parse;
}

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("STOREPILOT_MODEL", "");
  vi.stubEnv("DEMO_AI", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setAnthropicClient(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function store(plan: string) {
  const ctx = await makeStore({ plan });
  await syncDisputes(ctx);
  const open = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", orderId: { not: null } },
    orderBy: { initiatedAt: "asc" },
  });
  expect(open.length).toBeGreaterThanOrEqual(3);
  return { ctx, open };
}

/** A fresh StoreContext, as the next request would load it. */
async function reload(ctx: StoreContext): Promise<StoreContext> {
  return { ...ctx, shop: await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } }) };
}
const usedAt = async (shopId: string) => (await prisma.shop.findUniqueOrThrow({ where: { id: shopId } })).aiTrialUsedAt;

it("gives a Free store exactly one Claude draft, with Growth's model, then templates", async () => {
  const parse = stubClaude();
  const { ctx, open } = await store("free");
  const before = await detailLoader(ctx, open[0].id);
  expect(before).toMatchObject({ aiTrialAvailable: true, aiTrialUsed: false, aiDrafts: false, planAllowsAi: false });

  const first = await draftEvidence(ctx, open[0].id);
  expect(first).toMatchObject({ source: "AI", model: MODEL_GROWTH });
  expect(parse).toHaveBeenCalledTimes(1);
  expect(parse.mock.calls[0][0].model).toBe(MODEL_GROWTH);
  expect(await usedAt(ctx.shop.id)).toBeInstanceOf(Date);

  // Even with the stale context from before the trial, the next draft is a template.
  const again = await draftEvidence(ctx, open[0].id);
  const other = await draftEvidence(await reload(ctx), open[1].id);
  expect(again.source).toBe("TEMPLATE");
  expect(other.source).toBe("TEMPLATE");
  expect(parse).toHaveBeenCalledTimes(1);

  const after = await detailLoader(await reload(ctx), open[0].id);
  expect(after).toMatchObject({ aiTrialAvailable: false, aiTrialUsed: true });
});

it("two drafts at once use the trial once", async () => {
  const parse = stubClaude();
  const { ctx, open } = await store("free");
  const drafts = await Promise.all([draftEvidence(ctx, open[0].id), draftEvidence(ctx, open[1].id), draftEvidence(ctx, open[2].id)]);
  expect(drafts.map((d) => d.source).sort()).toEqual(["AI", "TEMPLATE", "TEMPLATE"]);
  expect(parse).toHaveBeenCalledTimes(1);
  expect(await prisma.evidenceDraft.count({ where: { source: "AI" } })).toBe(1);
});

it.each([
  ["an API error", () => { throw new Error("overloaded"); }, /isn't available right now/],
  ["a refusal", () => ({ stop_reason: "refusal", parsed_output: parsed }), /didn't pass/],
  ["a rejected draft", () => ({ stop_reason: "end_turn", parsed_output: { ...parsed, rebuttalLetter: "Refund of 999.99 was [insert date]." } }), /didn't pass/],
])("gives the trial back when Claude fails with %s, and says so on the draft", async (_, fail, why) => {
  const parse = stubClaude(fail);
  const { ctx, open } = await store("free");
  const draft = await draftEvidence(ctx, open[0].id);
  expect(draft.source).toBe("TEMPLATE");
  // The merchant sees why it's a template and that Redraft tries Claude again.
  expect(draft.aiFallback).toMatch(why);
  expect(draft.aiFallback).toMatch(/Press Redraft to try Claude again \(your free Claude draft wasn't used\)/);
  const view = await detailLoader(await reload(ctx), open[0].id);
  expect((view as { drafts: Array<{ notes: string[] }> }).drafts[0].notes[0]).toBe(draft.aiFallback);
  expect(await usedAt(ctx.shop.id)).toBeNull();
  expect(await detailLoader(await reload(ctx), open[0].id)).toMatchObject({ aiTrialAvailable: true, aiTrialUsed: false });

  // The next draft gets the trial.
  parse.mockImplementation(async (r: { model: string }) => ok(r.model));
  expect((await draftEvidence(await reload(ctx), open[0].id)).source).toBe("AI");
  expect(await usedAt(ctx.shop.id)).toBeInstanceOf(Date);
});

it("without an Anthropic key a Free store keeps its trial", async () => {
  const { ctx, open } = await store("free");
  expect(await detailLoader(ctx, open[0].id)).toMatchObject({ aiTrialAvailable: false, aiTrialUsed: false });
  expect((await draftEvidence(ctx, open[0].id)).source).toBe("TEMPLATE");
  expect(await usedAt(ctx.shop.id)).toBeNull();
});

it.each([
  ["growth", MODEL_GROWTH],
  ["pro", MODEL_PRO],
])("leaves %s alone: Claude on every draft, no trial used", async (plan, model) => {
  const parse = stubClaude();
  const { ctx, open } = await store(plan);
  for (const d of open.slice(0, 2)) expect(await draftEvidence(ctx, d.id)).toMatchObject({ source: "AI", model });
  expect((await draftEvidence(ctx, open[0].id)).source).toBe("AI");
  expect(parse).toHaveBeenCalledTimes(3);
  expect(await usedAt(ctx.shop.id)).toBeNull();
  expect(await detailLoader(ctx, open[0].id)).toMatchObject({ aiTrialAvailable: false, aiTrialUsed: false });
});

it("the demo on Free never calls Claude: template draft, trial untouched", async () => {
  await resetAllDemoStores();
  const parse = stubClaude();
  const visit = () => new Request("http://app.test/demo", { headers: { Cookie: "sp_demo=0123456789abcdef0123456789abcdef" } });
  const seeded = await demoContext(visit());
  await prisma.shop.update({ where: { id: seeded.shop.id }, data: { plan: "free" } });
  const ctx = await demoContext(visit());
  const row = await prisma.dispute.findFirstOrThrow({
    where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", snapshot: { not: null } },
  });
  expect(await detailLoader(ctx, row.id)).toMatchObject({ aiTrialAvailable: false, aiTrialUsed: false, isDemo: true });
  const draft = await draftEvidence(ctx, row.id);
  expect(draft.source).toBe("TEMPLATE");
  expect(parse).not.toHaveBeenCalled();
  expect(await usedAt(ctx.shop.id)).toBeNull();
});
