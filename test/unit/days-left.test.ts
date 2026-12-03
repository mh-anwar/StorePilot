import { expect, it } from "vitest";
import { daysLeft } from "../../app/lib/disputes/views.server";

const now = new Date("2026-07-15T12:00:00Z");
const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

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
