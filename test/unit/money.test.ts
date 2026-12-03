import { describe, expect, it } from "vitest";
import { isShopCurrency, moneyWithOthers, otherCurrenciesText, sumByCurrency, totalParts } from "../../app/lib/disputes/money";

describe("sumByCurrency", () => {
  it("never adds amounts in different currencies together", () => {
    const t = sumByCurrency(
      [
        { amountCents: 10000, currencyCode: "USD" },
        { amountCents: 8000, currencyCode: "EUR" },
        { amountCents: 6000, currencyCode: "EUR" },
        { amountCents: 2500, currencyCode: "GBP" },
        { amountCents: 500 },
      ],
      "USD",
    );
    expect(t.cents).toBe(10500);
    expect(t.other).toEqual([
      { currencyCode: "EUR", count: 2, cents: 14000 },
      { currencyCode: "GBP", count: 1, cents: 2500 },
    ]);
  });

  it("matches currency codes regardless of case", () => {
    expect(isShopCurrency("usd", "USD")).toBe(true);
    expect(isShopCurrency("EUR", "USD")).toBe(false);
    expect(isShopCurrency(null, "USD")).toBe(true);
  });
});

describe("otherCurrenciesText", () => {
  it("is null when everything is in the shop's currency", () => {
    expect(otherCurrenciesText([])).toBeNull();
    expect(otherCurrenciesText(undefined)).toBeNull();
  });
  it("names the count and amount per currency", () => {
    expect(otherCurrenciesText([{ currencyCode: "EUR", count: 2, cents: 14000 }])).toBe("plus 2 disputes in EUR: €140.00");
    expect(otherCurrenciesText([{ currencyCode: "EUR", count: 1, cents: 14000 }])).toBe("plus 1 dispute in EUR: €140.00");
    expect(
      otherCurrenciesText([
        { currencyCode: "EUR", count: 2, cents: 14000 },
        { currencyCode: "GBP", count: 1, cents: 2000 },
      ]),
    ).toBe("plus 2 disputes in EUR: €140.00; 1 in GBP: £20.00");
  });
});

it("moneyWithOthers keeps each currency separate", () => {
  expect(moneyWithOthers(120000, "USD", [])).toBe("$1,200.00");
  expect(moneyWithOthers(120000, "USD", [{ currencyCode: "EUR", count: 1, cents: 14000 }])).toBe("$1,200.00 + €140.00");
  expect(moneyWithOthers(0, "USD", [{ currencyCode: "EUR", count: 1, cents: 14000 }])).toBe("€140.00");
  expect(moneyWithOthers(0, "USD", undefined)).toBe("$0.00");
});

it("totalParts shows other currencies as the amount when nothing is in the shop's", () => {
  const eur = [{ currencyCode: "EUR", count: 2, cents: 14000 }];
  expect(totalParts(5000, "USD", eur)).toEqual({ amount: "$50.00", plus: "plus 2 disputes in EUR: €140.00" });
  expect(totalParts(0, "USD", eur)).toEqual({ amount: "€140.00", plus: null });
  expect(totalParts(0, "USD", [])).toEqual({ amount: "$0.00", plus: null });
});
