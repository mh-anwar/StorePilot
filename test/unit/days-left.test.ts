// The inbox countdown and the deadline alerts both read daysLeft.
import { expect, it } from "vitest";
import { dueLabel } from "../../app/components/format";
import { daysLeft } from "../../app/lib/disputes/views.server";

const now = new Date("2026-12-03T12:00:00Z");
const inHours = (h: number) => new Date(now.getTime() + h * 3600_000);

it("shows a deadline a few hours away as due today, not tomorrow", () => {
  expect(daysLeft(inHours(2), now)).toBe(0);
  expect(dueLabel(daysLeft(inHours(2), now)).text).toBe("Due today");
  expect(dueLabel(daysLeft(inHours(23), now)).text).toBe("Due today");
});

it("shows a deadline that passed a few hours ago as passed", () => {
  expect(daysLeft(inHours(-2), now)).toBe(-1);
  expect(Object.is(daysLeft(inHours(-2), now), -0)).toBe(false);
  expect(dueLabel(daysLeft(inHours(-2), now)).text).toBe("Deadline passed");
});

it("counts whole days left", () => {
  expect(daysLeft(inHours(25), now)).toBe(1);
  expect(dueLabel(daysLeft(inHours(25), now)).text).toBe("Due tomorrow");
  expect(daysLeft(inHours(24 * 7 + 1), now)).toBe(7);
  expect(daysLeft(null, now)).toBeNull();
});
