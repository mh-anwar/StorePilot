import { expect, it } from "vitest";
import { summaryEmail, type MonthSummary } from "../../app/lib/alerts/summary.server";

const base: MonthSummary = {
  opened: 0,
  openedCents: 0,
  openedOther: [],
  answered: 0,
  won: 0,
  wonCents: 0,
  wonOther: [],
  lost: 0,
  unanswered: 0,
  unansweredCents: 0,
  unansweredOther: [],
  openNow: 0,
  currencyCode: "USD",
};

it("keeps disputes in other currencies out of the shop-currency totals", () => {
  const s: MonthSummary = {
    ...base,
    opened: 3,
    openedCents: 20000,
    openedOther: [{ currencyCode: "EUR", count: 1, cents: 14000 }],
    answered: 2,
    won: 3,
    wonCents: 26400,
    wonOther: [{ currencyCode: "EUR", count: 2, cents: 14000 }],
    lost: 1,
    unanswered: 1,
    unansweredCents: 0,
    unansweredOther: [{ currencyCode: "GBP", count: 1, cents: 5000 }],
  };
  const { subject, text } = summaryEmail("Juniper", "j.myshopify.com", "December 2030", s, "free");
  expect(subject).toBe("StorePilot in December 2030: $264.00 + €140.00 recovered");
  expect(text).toContain("- New disputes: 3 ($200.00, plus 1 dispute in EUR: €140.00)");
  expect(text).toContain("- Won: 3 ($264.00, plus 2 disputes in EUR: €140.00 back in your account)");
  expect(text).toContain("1 dispute (£50.00) closed as lost without a response.");
  expect(text).not.toContain("$404.00"); // 264 + 140 summed across currencies
});

it("headlines a month won only in another currency in that currency", () => {
  const s: MonthSummary = { ...base, won: 1, wonOther: [{ currencyCode: "EUR", count: 1, cents: 9900 }] };
  expect(summaryEmail("Juniper", "j.myshopify.com", "December 2030", s, "free").subject).toBe(
    "StorePilot in December 2030: €99.00 recovered",
  );
});

it("reads as before when everything is in the shop's currency", () => {
  const s: MonthSummary = { ...base, won: 1, wonCents: 26400, opened: 1, openedCents: 26400 };
  const { subject, text } = summaryEmail("Juniper", "j.myshopify.com", "December 2030", s, "free");
  expect(subject).toBe("StorePilot in December 2030: $264.00 recovered");
  expect(text).toContain("- Won: 1 ($264.00 back in your account)");
});
