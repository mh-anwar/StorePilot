// One free Claude draft per Free store (Shop.aiTrialUsedAt). Free stores
// otherwise only get template drafts; one real Claude draft on their own
// dispute shows what Growth does better than any plans page.

import prisma from "../../../db.server";
import { planFor } from "../../billing/plans";
import type { StoreContext } from "../../context.server";
import { aiAvailable } from "./ai.server";
import { aiTrialEligible, type AiTrialState } from "./ai-trial";

function stateOf(ctx: StoreContext): AiTrialState {
  return {
    planAiDrafts: planFor(ctx.shop.plan).aiDrafts,
    aiAvailable: aiAvailable(),
    isDemo: ctx.isDemo,
    demoAi: process.env.DEMO_AI === "on",
    aiTrialUsedAt: ctx.shop.aiTrialUsedAt ?? null,
  };
}

/** For the dispute page: whether the next draft would be the free Claude draft, and whether it was used. */
export function aiTrialFlags(ctx: StoreContext) {
  const state = stateOf(ctx);
  return {
    aiTrialAvailable: aiTrialEligible(state),
    aiTrialUsed: !state.planAiDrafts && Boolean(state.aiTrialUsedAt),
  };
}

/**
 * Takes the trial before Claude is called, in one conditional write, so two
 * drafts at once can't both use it. Returns the claim's timestamp (pass it to
 * returnAiTrial if the draft falls back to the template), or null when the
 * store isn't eligible or another draft took the trial first.
 */
export async function claimAiTrial(ctx: StoreContext): Promise<Date | null> {
  if (!aiTrialEligible(stateOf(ctx))) return null;
  const at = new Date();
  const taken = await prisma.shop.updateMany({
    where: { id: ctx.shop.id, aiTrialUsedAt: null },
    data: { aiTrialUsedAt: at },
  });
  return taken.count ? at : null;
}

/** Gives the trial back when Claude didn't write the draft after all (failed, timed out, rejected). */
export async function returnAiTrial(ctx: StoreContext, claimedAt: Date) {
  await prisma.shop.updateMany({
    where: { id: ctx.shop.id, aiTrialUsedAt: claimedAt },
    data: { aiTrialUsedAt: null },
  });
}
