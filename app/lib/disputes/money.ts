// Adding up dispute amounts when a store has disputes in more than one
// currency. Totals are in the shop's currency only; disputes in any other
// currency are counted per currency and shown next to the total ("plus 2
// disputes in EUR: €140.00"), never converted or summed into it. Client-safe.

import { formatMoney } from "./evidence";

/** Disputes in one currency other than the shop's: how many and their sum. */
export interface CurrencyAmount {
  currencyCode: string;
  count: number;
  cents: number;
}

/** A running total in the shop's currency plus the disputes in other currencies. */
export interface MoneyTotal {
  cents: number;
  other: CurrencyAmount[];
}

const norm = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();

/** True when `code` is the shop's currency (or unknown, which we treat as the shop's). */
export function isShopCurrency(code: string | null | undefined, shopCurrency: string | null | undefined): boolean {
  const c = norm(code);
  const shop = norm(shopCurrency);
  return !c || !shop || c === shop;
}

/** Adds one dispute amount in place to the other-currency list. Kept sorted by currency code. */
export function addOther(list: CurrencyAmount[], currencyCode: string, cents: number): void {
  const code = norm(currencyCode);
  const hit = list.find((o) => o.currencyCode === code);
  if (hit) {
    hit.count++;
    hit.cents += cents;
    return;
  }
  list.push({ currencyCode: code, count: 1, cents });
  list.sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
}

/** Adds one dispute amount to a total: into `cents` if it's in the shop's currency, else into `other`. */
export function addAmount(total: MoneyTotal, cents: number, currencyCode: string | null | undefined, shopCurrency: string): void {
  if (isShopCurrency(currencyCode, shopCurrency)) total.cents += cents;
  else addOther(total.other, currencyCode ?? "", cents);
}

/** Sums rows into the shop's currency, keeping other currencies apart. */
export function sumByCurrency(
  rows: Array<{ amountCents: number; currencyCode?: string | null }>,
  shopCurrency: string,
): MoneyTotal {
  const total: MoneyTotal = { cents: 0, other: [] };
  for (const r of rows) addAmount(total, r.amountCents, r.currencyCode, shopCurrency);
  return total;
}

/**
 * "plus 2 disputes in EUR: €140.00" (or with several currencies,
 * "plus 2 disputes in EUR: €140.00; 1 in GBP: £20.00"). Null when there are none.
 */
export function otherCurrenciesText(other: CurrencyAmount[] | undefined, noun = "dispute"): string | null {
  if (!other?.length) return null;
  const parts = other.map((o, i) => {
    const count = i === 0 ? `${o.count} ${o.count === 1 ? noun : `${noun}s`}` : String(o.count);
    return `${count} in ${o.currencyCode}: ${formatMoney(o.cents, o.currencyCode)}`;
  });
  return `plus ${parts.join("; ")}`;
}

/**
 * Compact, for stat tiles and table cells: "$1,200.00 + €140.00". The shop's
 * currency is left out when it's zero and other currencies have amounts.
 */
export function moneyWithOthers(cents: number, currencyCode: string, other: CurrencyAmount[] | undefined): string {
  const rest = (other ?? []).map((o) => formatMoney(o.cents, o.currencyCode));
  return (cents === 0 && rest.length ? rest : [formatMoney(cents, currencyCode), ...rest]).join(" + ");
}

/**
 * For sentences: the amount to show and the "plus ..." note to append. When
 * nothing is in the shop's currency but other currencies have amounts, those
 * become the amount ("€140.00 + £20.00") rather than "$0.00 (plus ...)".
 */
export function totalParts(
  cents: number,
  currencyCode: string,
  other: CurrencyAmount[] | undefined,
): { amount: string; plus: string | null } {
  if (cents === 0 && other?.length) return { amount: moneyWithOthers(0, currencyCode, other), plus: null };
  return { amount: formatMoney(cents, currencyCode), plus: otherCurrenciesText(other) };
}
