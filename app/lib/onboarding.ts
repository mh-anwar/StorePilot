// First-run setup guide for the home page. Pure and client-safe: the loader
// passes in what it knows about the shop and this decides which steps are done.
//
// The merchant usually installed because of one dispute, so when a dispute is
// open, answering it is the first step. The rest measurably improve that
// response: without a support email or policies the evidence pack has gaps the
// bank will notice. Importing disputes happens at install, so it only leads
// when it hasn't run yet and nothing is open.

import { deadlinePassed, hoursLeft } from "./disputes/deadline";

export type SetupStepId = "answer" | "sync" | "contact" | "policies" | "plan";

export interface SetupStep {
  id: SetupStepId;
  title: string;
  description: string;
  done: boolean;
  /** Where the step's button goes. `null` means the button posts an intent instead. */
  href: string | null;
  intent?: "sync" | "use_shop_email";
  cta: string;
  /** Not needed to finish setup (the plan step); left out of the progress count. */
  optional?: boolean;
  /** A second, quieter way through the step (e.g. "Use another address"). */
  alt?: { href: string; label: string };
}

export interface SetupInput {
  lastSyncedAt: string | null;
  supportEmail: string | null;
  refundPolicy: string | null;
  shippingPolicy: string | null;
  plan: string;
  setupDismissedAt: string | null;
  /** The open dispute to answer first (see pickMostUrgent), if any. */
  firstDispute?: { id: string; orderName: string | null } | null;
  /** Responses this store has submitted through StorePilot. */
  submittedCount?: number;
  /** The shop owner's email from Shopify, offered as the support email in one click. */
  shopEmail?: string | null;
}

export interface SetupGuide {
  steps: SetupStep[];
  /** Required steps done and in all; the optional plan step isn't counted, so finishing setup reads "N of N". */
  completed: number;
  total: number;
  /** Show the guide at all: not dismissed and something is left to do. */
  visible: boolean;
  /** Hidden by the merchant while required steps remain: offer to bring it back. */
  restorable: boolean;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** The same check the settings form uses. */
export const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);

export function setupGuide(input: SetupInput, base: string): SetupGuide {
  const submitted = input.submittedCount ?? 0;
  const first = input.firstDispute ?? null;
  const shopEmail = input.shopEmail?.trim() ?? "";
  const offerShopEmail = !input.supportEmail?.trim() && isEmail(shopEmail);

  const answer: SetupStep | null =
    first || submitted > 0
      ? {
          id: "answer",
          title: "Answer your most urgent dispute",
          description: first
            ? `Start with ${first.orderName ?? "the dispute"} at the top of this page. StorePilot gathers the evidence and drafts the response; you read it and submit.`
            : "Gather the evidence, read the drafted response and submit it before the deadline.",
          done: submitted > 0,
          href: first ? `${base}/disputes/${first.id}` : null,
          cta: "Open dispute",
        }
      : null;
  const sync: SetupStep = {
    id: "sync",
    title: "Import your disputes",
    description:
      "Pull every Shopify Payments dispute, open and closed, so deadlines and past losses show up here. New ones arrive automatically after that.",
    done: Boolean(input.lastSyncedAt),
    href: null,
    intent: "sync",
    cta: "Import disputes",
  };
  const contact: SetupStep = {
    id: "contact",
    title: "Add a customer support email",
    description:
      "Banks give more weight to merchants who were reachable. It goes into every rebuttal letter as the contact customers could have used.",
    done: Boolean(input.supportEmail?.trim()),
    ...(offerShopEmail
      ? {
          href: null,
          intent: "use_shop_email" as const,
          cta: `Use ${shopEmail}`,
          alt: { href: `${base}/settings`, label: "Use another address" },
        }
      : { href: `${base}/settings`, cta: "Add email" }),
  };
  const policies: SetupStep = {
    id: "policies",
    title: "Check your refund and shipping policies",
    description:
      "Policies are attached as evidence for “not as described” and “not received” claims. We load them from your store; make sure your refund policy is there, and your shipping policy if you ship physical goods.",
    // A shipping policy isn't required: stores selling digital goods have none, and
    // asking for one would keep the guide open for good (or get a made-up policy quoted to banks).
    done: Boolean(input.refundPolicy?.trim()),
    href: `${base}/settings`,
    cta: "Review policies",
  };
  const plan: SetupStep = {
    id: "plan",
    title: "Pick a plan",
    description:
      "Free covers 3 evidence packs a month with template drafts, plus one free draft written by Claude. Growth and Pro have Claude draft your responses, and Pro drafts the moment a dispute arrives.",
    done: input.plan !== "free",
    optional: true,
    href: `${base}/billing`,
    cta: "Compare plans",
  };
  // Import leads only on a store where nothing has arrived yet; otherwise it
  // has usually run at install and sits after the steps that matter more.
  const steps: SetupStep[] = answer
    ? [answer, contact, policies, sync, plan]
    : sync.done
      ? [contact, policies, sync, plan]
      : [sync, contact, policies, plan];
  // The plan step is optional: finishing the others is "set up".
  const required = steps.filter((s) => !s.optional);
  const requiredDone = required.every((s) => s.done);
  return {
    steps,
    completed: required.filter((s) => s.done).length,
    total: required.length,
    visible: !input.setupDismissedAt && !requiredDone,
    restorable: Boolean(input.setupDismissedAt) && !requiredDone,
  };
}

// ---- The dispute to answer first -------------------------------------------

export interface UrgentCandidate {
  id: string;
  status: string;
  evidenceDueBy: Date | string | null;
  evidenceSentOn?: Date | string | null;
  redactedAt?: Date | string | null;
  decision: string | null;
  amountCents: number;
}

/**
 * The open dispute to answer first: still answerable (needs a response, not
 * submitted, not erased, deadline not passed), not one the merchant chose to
 * accept; nearest deadline first, counted in whole hours left (hoursLeft), so
 * two disputes due within the same hour tie and the larger amount wins. A
 * dispute without a deadline sorts after every dated one. Amounts are
 * compared as stored, whatever the currency: they only break ties.
 */
export function pickMostUrgent<T extends UrgentCandidate>(rows: T[], now = new Date()): T | null {
  let best: { row: T; hours: number } | null = null;
  for (const r of rows) {
    if (r.status !== "NEEDS_RESPONSE" || r.evidenceSentOn || r.redactedAt || r.decision === "ACCEPT") continue;
    if (deadlinePassed(r.evidenceDueBy, now)) continue;
    const hours = hoursLeft(r.evidenceDueBy, now) ?? Number.POSITIVE_INFINITY;
    if (!best || hours < best.hours || (hours === best.hours && r.amountCents > best.row.amountCents)) {
      best = { row: r, hours };
    }
  }
  return best?.row ?? null;
}

// ---- The one banner above the inbox ----------------------------------------

export interface InboxBannerInput {
  open: number;
  overdue: number;
  dueToday: number;
  dueSoon: number;
  unanswered: number;
}

export type InboxBannerKind = "dueToday" | "dueSoon" | "overdue" | "unanswered";

/**
 * At most one banner above the inbox, the most important message first:
 * something due within 24 hours, then within 3 days (both still winnable),
 * then disputes already past their deadline, then money lost to unanswered
 * disputes (only worth saying while something is open).
 */
export function inboxBanner(s: InboxBannerInput): InboxBannerKind | null {
  if (s.dueToday > 0) return "dueToday";
  if (s.dueSoon > 0) return "dueSoon";
  if (s.overdue > 0) return "overdue";
  if (s.unanswered > 0 && s.open > 0) return "unanswered";
  return null;
}

// App Store reviews. We ask once StorePilot has visibly done its job: the
// first dispute won, or a second response submitted, whichever comes first.
// Never before, never in the demo, and at most once every 90 days.
// Shopify's own modal does the asking and applies its own rate limits; we never
// gate features on a review or offer anything for one.
export const REVIEW_INTERVAL_DAYS = 90;

export function shouldAskForReview(
  input: { won: number; submitted?: number; reviewRequestedAt: string | null; isDemo: boolean },
  now = new Date(),
): boolean {
  if (input.isDemo) return false;
  if (input.won < 1 && (input.submitted ?? 0) < 2) return false;
  if (!input.reviewRequestedAt) return true;
  const since = (now.getTime() - new Date(input.reviewRequestedAt).getTime()) / 86_400_000;
  return since >= REVIEW_INTERVAL_DAYS;
}
