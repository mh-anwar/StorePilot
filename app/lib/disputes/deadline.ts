// How urgent an evidence deadline is. Computed on the server (hours left) so
// the server and the browser render the same label. Client-safe.

export type DeadlineState = "none" | "overdue" | "today" | "soon" | "week" | "later";

type Tone = "neutral" | "warning" | "critical";

const HOUR = 3_600_000;

/** Whole hours until the deadline, rounded down; negative once it has passed. null without a deadline. */
export function hoursLeft(due: Date | string | null | undefined, now = new Date()): number | null {
  if (!due) return null;
  const ms = new Date(due).getTime() - now.getTime();
  return Math.floor(ms / HOUR);
}

/**
 * "today" means within the next 24 hours, not the calendar day: the
 * merchant's time zone isn't known here, and 24 hours is what matters.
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

export interface DeadlineCounts {
  overdue: number;
  dueToday: number;
}

/**
 * Open disputes past their deadline or due within 24 hours. Disputes the
 * merchant chose to accept, or already answered, aren't counted.
 */
export function countUrgent(
  rows: Array<{ status: string; evidenceDueBy: Date | string | null; decision: string | null; evidenceSentOn?: Date | string | null }>,
  now = new Date(),
): DeadlineCounts {
  let overdue = 0;
  let dueToday = 0;
  for (const r of rows) {
    if (r.status !== "NEEDS_RESPONSE" || r.decision === "ACCEPT" || r.evidenceSentOn) continue;
    const state = deadlineState(hoursLeft(r.evidenceDueBy, now));
    if (state === "overdue") overdue++;
    else if (state === "today") dueToday++;
  }
  return { overdue, dueToday };
}
