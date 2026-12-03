import { describe, expect, it } from "vitest";
import { countUrgent, deadlineLabel, deadlineState, hoursLeft } from "../../app/lib/disputes/deadline";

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
  it("counts open disputes due within 24 h or overdue, skipping accepted and answered ones", () => {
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
    expect(countUrgent(rows, now)).toEqual({ overdue: 1, dueToday: 2 });
  });
});
