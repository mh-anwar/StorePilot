// Plan keys come from forms and the database; only the three real plans count.
import { expect, it } from "vitest";
import { isPlanKey, planFor, PLANS } from "../../app/lib/billing/plans";

it("accepts the real plans only", () => {
  for (const key of ["free", "growth", "pro"]) expect(isPlanKey(key)).toBe(true);
  for (const key of ["toString", "constructor", "__proto__", "hasOwnProperty", "", "Pro", null, undefined, 3]) {
    expect(isPlanKey(key)).toBe(false);
  }
});

it("falls back to Free for anything that isn't a plan", () => {
  expect(planFor("constructor")).toBe(PLANS.free);
  expect(planFor("toString")).toBe(PLANS.free);
  expect(planFor(null)).toBe(PLANS.free);
  expect(planFor("pro")).toBe(PLANS.pro);
});
