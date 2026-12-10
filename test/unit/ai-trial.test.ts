// Who gets Free's one free Claude draft, and which note the dispute page shows.
import { describe, expect, it } from "vitest";
import { aiTrialEligible, type AiTrialState } from "../../app/lib/disputes/draft/ai-trial";
import { aiTrialNoteKind } from "../../app/components/dispute/AiTrialNote";
import type { DraftView } from "../../app/lib/disputes/records.server";
import type { DraftSource } from "../../app/lib/disputes/types";

const free: AiTrialState = { planAiDrafts: false, aiAvailable: true, isDemo: false, demoAi: false, aiTrialUsedAt: null };

describe("aiTrialEligible", () => {
  it("lets an unused Free store with Claude available have it", () => {
    expect(aiTrialEligible(free)).toBe(true);
  });

  it.each<[string, Partial<AiTrialState>]>([
    ["the plan writes Claude drafts itself", { planAiDrafts: true }],
    ["no Anthropic key is configured", { aiAvailable: false }],
    ["the trial was used", { aiTrialUsedAt: new Date() }],
    ["the trial was used (serialized date)", { aiTrialUsedAt: "2026-12-01T00:00:00.000Z" }],
    ["it's the demo", { isDemo: true }],
  ])("refuses when %s", (_, change) => {
    expect(aiTrialEligible({ ...free, ...change })).toBe(false);
  });

  it("lets the demo have it only with DEMO_AI=on", () => {
    expect(aiTrialEligible({ ...free, isDemo: true, demoAi: true })).toBe(true);
  });
});

function draft(source: DraftSource, version: number): DraftView {
  return { id: `d${version}`, version, source, model: null, fields: {}, notes: [], savedToShopifyAt: null, submittedAt: null, createdAt: "2026-12-10T00:00:00.000Z" };
}

describe("aiTrialNoteKind", () => {
  const base = { planAllowsAi: false, aiTrialUsed: true };

  it("shows the trial note on Free's Claude draft, also after the merchant edits it", () => {
    expect(aiTrialNoteKind({ ...base, drafts: [draft("AI", 1)] })).toBe("trial");
    expect(aiTrialNoteKind({ ...base, drafts: [draft("MERCHANT", 2), draft("AI", 1)] })).toBe("trial");
  });

  it("says Growth would have Claude write later template drafts", () => {
    expect(aiTrialNoteKind({ ...base, drafts: [draft("TEMPLATE", 2), draft("AI", 1)] })).toBe("upsell");
    expect(aiTrialNoteKind({ ...base, drafts: [draft("MERCHANT", 2), draft("TEMPLATE", 1)] })).toBe("upsell");
    // The demo (no Claude key, trial never used) shows the same note.
    expect(aiTrialNoteKind({ planAllowsAi: false, aiTrialUsed: false, drafts: [draft("TEMPLATE", 1)] })).toBe("upsell");
  });

  it("shows nothing on paid plans, before a draft, or on an AI draft from before a downgrade", () => {
    expect(aiTrialNoteKind({ planAllowsAi: true, aiTrialUsed: false, drafts: [draft("TEMPLATE", 1)] })).toBeNull();
    expect(aiTrialNoteKind({ ...base, drafts: [] })).toBeNull();
    expect(aiTrialNoteKind({ ...base, drafts: [draft("MERCHANT", 1)] })).toBeNull();
    expect(aiTrialNoteKind({ planAllowsAi: false, aiTrialUsed: false, drafts: [draft("AI", 1)] })).toBeNull();
  });
});
