// Free plan, under the draft: says when Claude wrote the store's one free AI
// draft, and on later template drafts that Growth would have Claude write it.
import type { DraftView } from "../../lib/disputes/records.server";

export interface AiTrialNoteProps {
  /** The plan writes Claude drafts itself (Growth, Pro): no note. */
  planAllowsAi: boolean;
  /** This Free store has used its one free Claude draft. */
  aiTrialUsed?: boolean;
  /** Every version, newest first, as on the dispute page (only the source is read). */
  drafts: Array<Pick<DraftView, "source">>;
  base: string;
}

/** Which note the draft gets, or null. Edits by the merchant keep the note of the draft they started from. */
export function aiTrialNoteKind(p: Omit<AiTrialNoteProps, "base">): "trial" | "upsell" | null {
  if (p.planAllowsAi) return null;
  const written = p.drafts.find((d) => d.source !== "MERCHANT");
  if (!written) return null;
  if (written.source === "TEMPLATE") return "upsell";
  // An AI draft on Free is the trial one (or from before a downgrade, which gets no note).
  return written.source === "AI" && p.aiTrialUsed ? "trial" : null;
}

export function AiTrialNote(props: AiTrialNoteProps) {
  const kind = aiTrialNoteKind(props);
  const plans = `${props.base}/billing`;
  if (kind === "trial") {
    return (
      <s-banner tone="info">
        <s-stack gap="small-200">
          <s-text>Claude wrote this draft. This is your one free AI draft; on Growth and Pro, Claude drafts every response.</s-text>
          <s-stack direction="inline">
            <s-button href={plans}>See plans</s-button>
          </s-stack>
        </s-stack>
      </s-banner>
    );
  }
  if (kind === "upsell") {
    return (
      <s-paragraph color="subdued">
        Growth would have Claude write this one. <s-link href={plans}>See plans</s-link>
      </s-paragraph>
    );
  }
  return null;
}
