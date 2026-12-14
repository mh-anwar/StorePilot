// Plan limits. Safe to import from client code.
import { STAGE_NEW } from "../disputes/deadline";
import { PLAN_GROWTH, PLAN_PRO } from "./plan-names";

export type PlanKey = "free" | "growth" | "pro";

/**
 * Free trial on a store's first paid subscription (shopify.server.ts registers
 * the same default). A later subscription gets only what's left of it; see
 * trialDaysLeft in billing.server.ts.
 */
export const TRIAL_DAYS = 7;

export interface Plan {
  key: PlanKey;
  name: string; // name registered with the Billing API ("" for free)
  label: string;
  priceUsd: number;
  packsPerMonth: number; // Infinity = unlimited
  aiDrafts: boolean;
  autoDraft: boolean; // build + draft a pack as soon as a dispute arrives
  /**
   * Which deadline alert emails the plan sends, as alert stages (see
   * alertStage in disputes/deadline.ts): STAGE_NEW is the email when a dispute
   * arrives, 7/3/1 the reminders that many days before its deadline. Every
   * plan gets the arrival and the last-day email; the 7- and 3-day reminders
   * are paid. The merchant's own switch is Shop.deadlineAlerts.
   */
  alertStages: readonly number[];
  /** The prevention insights page (Free sees a preview). */
  insights: boolean;
  features: string[];
}

/** Arrival + the last day: what Free sends. */
export const FREE_ALERT_STAGES: readonly number[] = [STAGE_NEW, 1];
/** Arrival + 7, 3 and 1 day before the deadline. */
export const ALL_ALERT_STAGES: readonly number[] = [STAGE_NEW, 7, 3, 1];

// Feature lines shared by the plan cards, README and the App Store listing
// (test/unit/listing.test.ts checks the listing carries them).
export const FREE_ALERTS_FEATURE = "Email when a dispute arrives and 1 day before its deadline";
export const ALL_ALERTS_FEATURE = "Email when a dispute arrives and 7, 3 and 1 day before its deadline";
export const INSIGHTS_FEATURE = "Prevention insights: why disputes happen and what to change";

export const PLANS: Record<PlanKey, Plan> = {
  free: {
    key: "free",
    name: "",
    label: "Free",
    priceUsd: 0,
    packsPerMonth: 3,
    aiDrafts: false,
    autoDraft: false,
    alertStages: FREE_ALERT_STAGES,
    insights: false,
    features: [
      "3 evidence packs a month",
      "Fight-or-accept recommendation",
      "Template drafts, plus one free draft written by Claude",
      FREE_ALERTS_FEATURE,
    ],
  },
  growth: {
    key: "growth",
    name: PLAN_GROWTH,
    label: "Growth",
    priceUsd: 29,
    packsPerMonth: 30,
    aiDrafts: true,
    autoDraft: false,
    alertStages: ALL_ALERT_STAGES,
    insights: true,
    features: [
      "30 evidence packs a month",
      "Claude drafts your responses (template if Claude is unavailable)",
      "One win over $29 a month covers it",
      ALL_ALERTS_FEATURE,
      INSIGHTS_FEATURE,
    ],
  },
  pro: {
    key: "pro",
    name: PLAN_PRO,
    label: "Pro",
    priceUsd: 79,
    packsPerMonth: Number.POSITIVE_INFINITY,
    aiDrafts: true,
    autoDraft: true,
    alertStages: ALL_ALERT_STAGES,
    insights: true,
    features: [
      "Unlimited evidence packs",
      "Claude drafts with a stronger model (template if Claude is unavailable)",
      "Packs drafted the moment a dispute arrives",
      ALL_ALERTS_FEATURE,
      INSIGHTS_FEATURE,
    ],
  },
};

/** True for "free", "growth" and "pro" only (not "toString", "constructor" and the like). */
export function isPlanKey(key: unknown): key is PlanKey {
  return typeof key === "string" && Object.hasOwn(PLANS, key);
}

export function planFor(key: string | null | undefined): Plan {
  return isPlanKey(key) ? PLANS[key] : PLANS.free;
}

/** True when the plan sends every reminder (7, 3 and 1 day), not just arrival and the last day. */
export function hasAllReminders(plan: Plan): boolean {
  return ALL_ALERT_STAGES.every((s) => plan.alertStages.includes(s));
}

/**
 * The stage to email a dispute at on this plan, or null for no email now.
 * `stage` is alertStage() for its deadline, `lastStage` the smallest stage
 * already emailed (Dispute.alertStage). The first email about a dispute (the
 * arrival) always goes out, at whatever stage it was first seen, so a Free
 * store hears about a dispute that turned up with 3 days left. After that only
 * the plan's own stages do: on Free, nothing until the last day.
 */
export function planAlertStage(plan: Plan, stage: number | null, lastStage: number | null): number | null {
  if (stage === null || !plan.alertStages.length) return null;
  if (lastStage === null) return stage;
  return stage < lastStage && plan.alertStages.includes(stage) ? stage : null;
}

export function planKeyFromName(name: string | null | undefined): PlanKey {
  if (name === PLAN_PRO) return "pro";
  if (name === PLAN_GROWTH) return "growth";
  return "free";
}

/** Usage is counted per calendar month in UTC. */
export function periodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

export function packsRemaining(plan: Plan, used: number): number {
  return Math.max(0, plan.packsPerMonth - used);
}

/** When this month's pack allowance starts again: the 1st of next month, 00:00 UTC (see periodKey). */
export function nextPeriodStart(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}
