// Who gets the one free Claude draft on Free. Pure, so it is unit-tested on its own;
// the database side is in ai-trial.server.ts.

export interface AiTrialState {
  /** The plan's own drafts are templates (Free). */
  planAiDrafts: boolean;
  /** An Anthropic key (or a test client) is configured. */
  aiAvailable: boolean;
  isDemo: boolean;
  /** DEMO_AI=on: the demo may spend Anthropic credits. */
  demoAi: boolean;
  aiTrialUsedAt: Date | string | null;
}

/**
 * True when the next draft may be this store's one free Claude draft: the plan
 * has no AI drafts of its own, Claude is available, the trial is unused, and
 * this isn't the public demo (which never calls Claude unless DEMO_AI=on).
 */
export function aiTrialEligible(s: AiTrialState): boolean {
  return !s.planAiDrafts && s.aiAvailable && !s.aiTrialUsedAt && (!s.isDemo || s.demoAi);
}
