// One timeline for a dispute: the dates Shopify reports (opened, deadline,
// evidence sent, closed) merged with what happened in StorePilot (packs,
// drafts, edits, decisions). Client-safe and pure.

import { deadlinePassed } from "./deadline";

export interface TimelineActivity {
  id: string;
  kind: string;
  message: string;
  actor: string | null;
  createdAt: string;
}

export interface TimelineDispute {
  status: string;
  initiatedAt: string;
  evidenceDueBy: string | null;
  evidenceSentOn: string | null;
  finalizedOn: string | null;
}

export type TimelineIcon = "calendar" | "clock" | "check-circle" | "x-circle" | "send" | "note" | "edit" | "info" | "alert-circle" | "email";
export type TimelineTone = "neutral" | "success" | "critical" | "warning" | "info";

export interface TimelineEntry {
  id: string;
  at: string;
  text: string;
  /** Who did it, when it was a person (not "system"). */
  actor: string | null;
  icon: TimelineIcon;
  tone: TimelineTone;
  /** A milestone Shopify reports (shown with its date) rather than a StorePilot event. */
  milestone: boolean;
  /** Still ahead: the open deadline. */
  upcoming: boolean;
}

const ACTIVITY_ICON: Record<string, { icon: TimelineIcon; tone: TimelineTone }> = {
  pack_built: { icon: "note", tone: "info" },
  drafted: { icon: "edit", tone: "info" },
  edited: { icon: "edit", tone: "neutral" },
  saved: { icon: "note", tone: "neutral" },
  submitted: { icon: "send", tone: "success" },
  decided: { icon: "info", tone: "neutral" },
  outcome: { icon: "info", tone: "neutral" },
  dispute_updated: { icon: "info", tone: "neutral" },
  alerted: { icon: "email", tone: "neutral" },
  error: { icon: "alert-circle", tone: "critical" },
};

const CLOSED_TEXT: Record<string, { text: string; icon: TimelineIcon; tone: TimelineTone }> = {
  WON: { text: "Closed: you won", icon: "check-circle", tone: "success" },
  LOST: { text: "Closed: lost", icon: "x-circle", tone: "critical" },
  ACCEPTED: { text: "Closed: accepted", icon: "x-circle", tone: "neutral" },
  CHARGE_REFUNDED: { text: "Closed: refunded", icon: "info", tone: "neutral" },
};

export function disputeTimeline(d: TimelineDispute, activity: TimelineActivity[], now = new Date()): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const milestone = (id: string, at: string, text: string, icon: TimelineIcon, tone: TimelineTone, upcoming = false) =>
    entries.push({ id, at, text, actor: null, icon, tone, milestone: true, upcoming });

  milestone("opened", d.initiatedAt, "Opened by the cardholder's bank", "calendar", "neutral");
  if (d.evidenceSentOn) milestone("sent", d.evidenceSentOn, "Evidence sent to the bank", "send", "success");
  if (d.evidenceDueBy) {
    const passed = deadlinePassed(d.evidenceDueBy, now);
    const open = d.status === "NEEDS_RESPONSE";
    if (open && !passed) milestone("due", d.evidenceDueBy, "Evidence due", "clock", "warning", true);
    else if (open && passed) milestone("due", d.evidenceDueBy, "Evidence deadline passed without a response", "alert-circle", "critical");
    else if (!d.evidenceSentOn) milestone("due", d.evidenceDueBy, "Evidence deadline", "clock", "neutral");
  }
  if (d.finalizedOn) {
    const closed = CLOSED_TEXT[d.status] ?? { text: "Closed", icon: "info" as const, tone: "neutral" as const };
    milestone("closed", d.finalizedOn, closed.text, closed.icon, closed.tone);
  }

  for (const a of activity) {
    // These repeat a milestone above.
    if (a.kind === "dispute_opened") continue;
    if (a.kind === "outcome" && d.finalizedOn) continue;
    const look = ACTIVITY_ICON[a.kind] ?? { icon: "info" as const, tone: "neutral" as const };
    entries.push({
      id: a.id,
      at: a.createdAt,
      text: a.message,
      actor: a.actor && a.actor !== "system" ? a.actor : null,
      icon: look.icon,
      tone: look.tone,
      milestone: false,
      upcoming: false,
    });
  }

  // Oldest first, so it reads as a story; the open deadline ends it.
  return entries.sort((x, y) => {
    if (x.upcoming !== y.upcoming) return x.upcoming ? 1 : -1;
    return new Date(x.at).getTime() - new Date(y.at).getTime();
  });
}
