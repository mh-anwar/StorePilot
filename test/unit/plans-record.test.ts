import { expect, it } from "vitest";
import { recordLine } from "../../app/components/PlansView";

const base = { recoveredCents: 0, won: 0, unanswered: 0, unansweredCents: 0, atStakeCents: 0, open: 0, currencyCode: "USD", other: { atStake: [], recovered: [], lost: [], unanswered: [] } };

it("says nothing for a store with no disputes", () => {
  expect(recordLine(base)).toBeNull();
  expect(recordLine(undefined)).toBeNull();
});

it("puts the store's own numbers in one sentence", () => {
  expect(recordLine({ ...base, open: 2, atStakeCents: 82600, unanswered: 1, unansweredCents: 14200, won: 1, recoveredCents: 26400 })).toBe(
    "$826.00 is at stake in 2 open disputes; $142.00 was lost to disputes nobody answered; you have won back $264.00 in disputes.",
  );
  expect(recordLine({ ...base, won: 1, recoveredCents: 26400 })).toBe("You have won back $264.00 in disputes.");
});

it("names disputes in other currencies instead of adding them to the total", () => {
  const eur = [{ currencyCode: "EUR", count: 2, cents: 14000 }];
  expect(
    recordLine({ ...base, won: 3, recoveredCents: 26400, other: { ...base.other, recovered: eur } }),
  ).toBe("You have won back $264.00 in disputes (plus 2 disputes in EUR: €140.00).");
  expect(
    recordLine({ ...base, open: 1, atStakeCents: 0, other: { ...base.other, atStake: [{ currencyCode: "GBP", count: 1, cents: 5000 }] } }),
  ).toBe("£50.00 is at stake in 1 open dispute.");
});
