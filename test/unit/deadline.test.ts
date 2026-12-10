import { describe, expect, it } from "vitest";
import {
  alertStage,
  countUrgent,
  daysLeft,
  deadlineLabel,
  deadlinePhrase,
  deadlineState,
  dueByText,
  hoursLeft,
  lockedReason,
  STAGE_NEW,
} from "../../app/lib/disputes/deadline";

const now = new Date("2026-12-03T12:00:00Z");
const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

describe("hoursLeft", () => {
  it("rounds down, goes negative once passed, null without a deadline", () => {
    expect(hoursLeft(null, now)).toBeNull();
    expect(hoursLeft(at(5.9), now)).toBe(5);
    expect(hoursLeft(at(0.5), now)).toBe(0);
    expect(hoursLeft(at(-0.1), now)).toBe(-1);
    expect(hoursLeft(at(30).toISOString(), now)).toBe(30);
  });
});

describe("daysLeft", () => {
  it.each([
    [2, 0], // two hours left: due today, not "due tomorrow"
    [23.9, 0],
    [24, 1],
    [47, 1],
    [72, 3],
    [-1, -1], // passed an hour ago: past due, not -0 / "due today"
    [-25, -2],
  ])("%s hours before the deadline -> %s days left", (hours, days) => {
    const left = daysLeft(at(hours), now)!;
    expect(left).toBe(days);
    expect(Object.is(left, -0)).toBe(false);
  });
  it("returns null without a deadline", () => expect(daysLeft(null, now)).toBeNull());
});

describe("deadlineState", () => {
  it("buckets by hours left", () => {
    expect(deadlineState(null)).toBe("none");
    expect(deadlineState(-1)).toBe("overdue");
    expect(deadlineState(0)).toBe("today");
    expect(deadlineState(23)).toBe("today");
    expect(deadlineState(24)).toBe("soon");
    expect(deadlineState(71)).toBe("soon");
    expect(deadlineState(72)).toBe("week");
    expect(deadlineState(167)).toBe("week");
    expect(deadlineState(168)).toBe("later");
  });
});

describe("deadlineLabel", () => {
  it("says due today with the hours left, not 'due tomorrow', for a deadline hours away", () => {
    expect(deadlineLabel(5)).toEqual({ text: "Due today · 5 h left", tone: "critical", state: "today" });
    expect(deadlineLabel(0).text).toBe("Due within the hour");
  });
  it("flags passed deadlines", () => {
    expect(deadlineLabel(-3)).toEqual({ text: "Deadline passed", tone: "critical", state: "overdue" });
  });
  it("counts whole days further out", () => {
    expect(deadlineLabel(30)).toMatchObject({ text: "1 day left", tone: "critical" });
    expect(deadlineLabel(100)).toMatchObject({ text: "4 days left", tone: "warning" });
    expect(deadlineLabel(24 * 12 + 3)).toMatchObject({ text: "12 days left", tone: "neutral" });
    expect(deadlineLabel(null)).toMatchObject({ text: "No deadline", tone: "neutral" });
  });
});

describe("countUrgent", () => {
  it("counts open disputes overdue, due within 24 h and within 3 days, skipping accepted and answered ones", () => {
    const rows = [
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(3), decision: null },
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(20), decision: "FIGHT" },
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(-2), decision: null },
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(2), decision: "ACCEPT" },
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(2), decision: null, evidenceSentOn: at(-1) },
      { status: "NEEDS_RESPONSE", evidenceDueBy: at(48), decision: null },
      { status: "NEEDS_RESPONSE", evidenceDueBy: null, decision: null },
      { status: "UNDER_REVIEW", evidenceDueBy: at(1), decision: null },
      { status: "LOST", evidenceDueBy: at(-50), decision: null },
    ];
    expect(countUrgent(rows, now)).toEqual({ overdue: 1, dueToday: 2, dueSoon: 3 });
  });
});

// Every consumer (inbox, dispute page, write actions, alert emails) reads these
// same functions, so one table pins them all to the same answer per deadline.
describe("one deadline, every view", () => {
  const open = { status: "NEEDS_RESPONSE", evidenceSentOn: null, redactedAt: null };
  it.each([
    // hours ahead, label,                  tone,       state,     days, alert stage, email phrase,          locked
    [-1, "Deadline passed", "critical", "overdue", -1, null, "past its deadline", true],
    [1, "Due today · 1 h left", "critical", "today", 0, 1, "due within 24 hours", false],
    [23, "Due today · 23 h left", "critical", "today", 0, 1, "due within 24 hours", false],
    [25, "1 day left", "critical", "soon", 1, 3, "due in 1 day", false],
    [47, "1 day left", "critical", "soon", 1, 3, "due in 1 day", false],
    [72, "3 days left", "warning", "week", 3, 3, "due in 3 days", false],
    [168, "7 days left", "neutral", "later", 7, 7, "due in 7 days", false],
    [192, "8 days left", "neutral", "later", 8, STAGE_NEW, "due in 8 days", false],
  ] as const)("%s h ahead: %s", (h, text, tone, state, days, stage, phrase, locked) => {
    const due = at(h);
    const hours = hoursLeft(due, now)!;
    expect(deadlineLabel(hours)).toEqual({ text, tone, state });
    expect(daysLeft(due, now)).toBe(days);
    expect(alertStage(due, now)).toBe(stage);
    expect(deadlinePhrase(hours)).toBe(phrase);
    expect(lockedReason({ ...open, evidenceDueBy: due }, now) !== null).toBe(locked);
    // ISO strings (what loaders ship to the browser) give the same answers.
    expect(hoursLeft(due.toISOString(), now)).toBe(hours);
  });

  it("locks for submission, closing and erasure whatever the deadline", () => {
    const due = at(48);
    expect(lockedReason({ ...open, evidenceDueBy: due }, now)).toBeNull();
    expect(lockedReason({ ...open, evidenceDueBy: null }, now)).toBeNull();
    expect(lockedReason({ ...open, evidenceDueBy: due, evidenceSentOn: at(-1) }, now)).toMatch(/already submitted/);
    expect(lockedReason({ ...open, evidenceDueBy: due, status: "UNDER_REVIEW" }, now)).toMatch(/no longer accepts/);
    expect(lockedReason({ ...open, evidenceDueBy: due, redactedAt: at(-1) }, now)).toMatch(/erased/);
  });
});

describe("dueByText", () => {
  it("words the deadline in the shop's zone; the instant is unchanged", () => {
    expect(dueByText("2026-12-11T04:59:00Z", "America/Toronto")).toBe("Dec 10, 11:59 PM EST");
    expect(dueByText(new Date("2026-12-11T04:59:00Z"), "America/Los_Angeles")).toBe("Dec 10, 8:59 PM PST");
  });
  it("uses UTC without a zone and gives null without a deadline", () => {
    expect(dueByText("2026-12-11T04:59:00Z", null)).toBe("Dec 11, 4:59 AM UTC");
    expect(dueByText("2026-12-11T04:59:00Z", "Not/AZone")).toBe("Dec 11, 4:59 AM UTC");
    expect(dueByText(null, "America/Toronto")).toBeNull();
  });
});
