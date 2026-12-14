// Evidence deadlines: the one place that turns a due date into hours/days
// left, a label and tone, an alert stage, and "too late to change". The inbox,
// the dispute page, the write actions, the dashboard banners and the deadline
// alert emails all read it, so they can't disagree about a deadline.
// Client-safe (no server imports): the server computes hoursLeft and ships it,
// so the server and the browser render the same label.

import { formatShopDate } from "../shop-time";

export type DeadlineState = "none" | "overdue" | "today" | "soon" | "week" | "later";

type Tone = "neutral" | "warning" | "critical";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Due = Date | string | null | undefined;

const msLeft = (due: Due, now: Date): number | null => (due ? new Date(due).getTime() - now.getTime() : null);

/** Whole hours until the deadline, rounded down; negative once it has passed. null without a deadline. */
export function hoursLeft(due: Due, now = new Date()): number | null {
  const ms = msLeft(due, now);
  return ms === null ? null : Math.floor(ms / HOUR);
}

/**
 * Whole days left, rounded down: 0 = under 24 hours left, negative once it
 * has passed. Rounding up made a deadline two hours away read "due tomorrow"
 * and one that passed an hour ago read "due today" (Math.ceil of a small
 * negative number is -0).
 */
export function daysLeft(due: Due, now = new Date()): number | null {
  const ms = msLeft(due, now);
  return ms === null ? null : Math.floor(ms / DAY);
}

/** True once the deadline is behind us. No deadline never passes. */
export function deadlinePassed(due: Due, now = new Date()): boolean {
  const ms = msLeft(due, now);
  return ms !== null && ms < 0;
}

/**
 * "today" means within the next 24 hours, not the calendar day: the
 * merchant's time zone isn't known here, and 24 hours is what matters.
 * "soon" is under 3 days, "week" under 7.
 */
export function deadlineState(hours: number | null): DeadlineState {
  if (hours === null) return "none";
  if (hours < 0) return "overdue";
  if (hours < 24) return "today";
  if (hours < 72) return "soon";
  if (hours < 168) return "week";
  return "later";
}

export function deadlineLabel(hours: number | null): { text: string; tone: Tone; state: DeadlineState } {
  const state = deadlineState(hours);
  switch (state) {
    case "none":
      return { text: "No deadline", tone: "neutral", state };
    case "overdue":
      return { text: "Deadline passed", tone: "critical", state };
    case "today":
      return { text: hours! < 1 ? "Due within the hour" : `Due today · ${hours} h left`, tone: "critical", state };
    default: {
      const days = Math.floor(hours! / 24);
      const text = days === 1 ? "1 day left" : `${days} days left`;
      return { text, tone: state === "soon" ? "critical" : state === "week" ? "warning" : "neutral", state };
    }
  }
}

/**
 * The due time in the shop's own zone ("Dec 10, 11:59 PM EST"), or null
 * without a deadline. Only the wording is local; the deadline stays a UTC instant.
 */
export function dueByText(due: Due, zone: string | null | undefined): string | null {
  return formatShopDate(due, zone, "deadline") || null;
}

/** How the deadline reads inside a sentence of an alert email ("Chargeback on #1041 due in 3 days"). */
export function deadlinePhrase(hours: number): string {
  if (hours < 0) return "past its deadline";
  if (hours < 24) return "due within 24 hours";
  const days = Math.floor(hours / 24);
  return days === 1 ? "due in 1 day" : `due in ${days} days`;
}

// ---- Alert stages -----------------------------------------------------------

/** "New" stage: any open dispute we haven't emailed about yet. */
export const STAGE_NEW = 99;
/** Alerts go out as a deadline comes within 7, 3 and 1 days. */
export const ALERT_DAYS = [1, 3, 7] as const;

/**
 * The alert stage for a deadline: the smallest of 7/3/1 days that the time
 * left is within (inclusive, so exactly 3 days left is the 3-day alert), else
 * STAGE_NEW. Past deadlines get no stage; nothing can be done about them.
 */
export function alertStage(due: Due, now = new Date()): number | null {
  const ms = msLeft(due, now);
  if (ms === null || ms < 0) return null;
  for (const d of ALERT_DAYS) if (ms <= d * DAY) return d;
  return STAGE_NEW;
}

/** True when a dispute has reached a stage we haven't emailed about. */
export function needsAlert(stage: number | null, lastStage: number | null): boolean {
  return stage !== null && stage < (lastStage ?? Number.POSITIVE_INFINITY);
}

// ---- Locking ----------------------------------------------------------------

/**
 * Why a dispute can't take changes any more (a new draft, an edit, a decision,
 * a pack), or null while it still can. The detail page's `editable` and the
 * write actions both use this, so a hand-made request can't do what the page
 * no longer offers.
 */
export function lockedReason(
  row: { status: string; evidenceSentOn: Date | string | null; redactedAt: Date | string | null; evidenceDueBy: Due },
  now = new Date(),
): string | null {
  if (row.redactedAt) return "The customer's data on this dispute was erased at their request.";
  if (row.evidenceSentOn) return "Evidence for this dispute was already submitted.";
  if (row.status !== "NEEDS_RESPONSE") return "This dispute no longer accepts a response.";
  if (deadlinePassed(row.evidenceDueBy, now)) return "The evidence deadline has passed.";
  return null;
}

/**
 * The one definition of a dispute the merchant can still answer: open, not
 * answered, not erased, deadline not passed, and not marked to accept. The
 * inbox's "Needs response" count and amount, its sort order, the "Answer this
 * one first" card and the bulk bar all use it; everything else is dead for
 * them (accepted, past the deadline, already answered).
 */
export function isAnswerable(
  row: Parameters<typeof lockedReason>[0] & { decision: string | null },
  now = new Date(),
): boolean {
  return row.decision !== "ACCEPT" && lockedReason(row, now) === null;
}

// ---- Counts for the dashboard banners ---------------------------------------

export interface DeadlineCounts {
  overdue: number;
  /** Due within 24 hours. */
  dueToday: number;
  /** Due within 3 days (includes dueToday). */
  dueSoon: number;
}

/**
 * Open disputes past their deadline, due within 24 hours, and due within 3
 * days. Disputes the merchant chose to accept, or already answered, aren't
 * counted.
 */
export function countUrgent(
  rows: Array<{ status: string; evidenceDueBy: Due; decision: string | null; evidenceSentOn?: Date | string | null }>,
  now = new Date(),
): DeadlineCounts {
  let overdue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const r of rows) {
    if (r.status !== "NEEDS_RESPONSE" || r.decision === "ACCEPT" || r.evidenceSentOn) continue;
    const state = deadlineState(hoursLeft(r.evidenceDueBy, now));
    if (state === "overdue") overdue++;
    if (state === "today") dueToday++;
    if (state === "today" || state === "soon") dueSoon++;
  }
  return { overdue, dueToday, dueSoon };
}
