// Win rate and money recovered, by month and by reason code, for the
// dashboard. Pure: rows in, numbers out. Money sums are in the shop's
// currency only; disputes in other currencies go in recoveredOther/lostOther
// (see money.ts) so amounts in different currencies are never added together.

import { addOther, isShopCurrency, type CurrencyAmount } from "./money";

export interface OutcomeRow {
  status: string;
  reason: string;
  amountCents: number;
  /** Missing means the shop's currency. */
  currencyCode?: string | null;
  initiatedAt: Date | string;
  finalizedOn: Date | string | null;
}

export interface OutcomeBucket {
  won: number;
  lost: number;
  /** Won amount in the shop's currency. */
  recoveredCents: number;
  /** Lost amount in the shop's currency. */
  lostCents: number;
  /** Won disputes in other currencies, per currency. */
  recoveredOther: CurrencyAmount[];
  /** Lost disputes in other currencies, per currency. */
  lostOther: CurrencyAmount[];
  /** 0..100 of won + lost, null when nothing was decided. */
  winRate: number | null;
}

export interface MonthBucket extends OutcomeBucket {
  month: string; // YYYY-MM (UTC)
  /** Disputes the bank opened that month. */
  opened: number;
}

export interface ReasonBucket extends OutcomeBucket {
  reason: string;
  /** Every dispute with this reason, any status. */
  total: number;
}

const monthOf = (v: Date | string) => new Date(v).toISOString().slice(0, 7);

function empty(): OutcomeBucket {
  return { won: 0, lost: 0, recoveredCents: 0, lostCents: 0, recoveredOther: [], lostOther: [], winRate: null };
}

function add(b: OutcomeBucket, r: OutcomeRow, currency: string) {
  if (r.status === "WON") {
    b.won++;
    if (isShopCurrency(r.currencyCode, currency)) b.recoveredCents += r.amountCents;
    else addOther(b.recoveredOther, r.currencyCode ?? "", r.amountCents);
  } else if (r.status === "LOST") {
    b.lost++;
    if (isShopCurrency(r.currencyCode, currency)) b.lostCents += r.amountCents;
    else addOther(b.lostOther, r.currencyCode ?? "", r.amountCents);
  }
}

function rate(b: OutcomeBucket) {
  b.winRate = b.won + b.lost ? Math.round((b.won / (b.won + b.lost)) * 100) : null;
}

/** The last `months` calendar months (UTC), oldest first, including empty ones. */
export function lastMonths(months: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/**
 * Outcomes counted in the month the dispute closed (finalizedOn, or the month
 * it opened if Shopify didn't say); "opened" counts by the month it opened.
 * `currency` is the shop's currency; with none, every amount counts as its.
 */
export function outcomesByMonth(rows: OutcomeRow[], months = 6, now = new Date(), currency = ""): MonthBucket[] {
  const keys = lastMonths(months, now);
  const byKey = new Map<string, MonthBucket>(keys.map((month) => [month, { month, opened: 0, ...empty() }]));
  for (const r of rows) {
    const opened = byKey.get(monthOf(r.initiatedAt));
    if (opened) opened.opened++;
    if (r.status !== "WON" && r.status !== "LOST") continue;
    const closed = byKey.get(monthOf(r.finalizedOn ?? r.initiatedAt));
    if (closed) add(closed, r, currency);
  }
  const out = [...byKey.values()];
  out.forEach(rate);
  return out;
}

/** One row per reason code seen, most disputes first. */
export function outcomesByReason(rows: OutcomeRow[], currency = ""): ReasonBucket[] {
  const byReason = new Map<string, ReasonBucket>();
  for (const r of rows) {
    let b = byReason.get(r.reason);
    if (!b) {
      b = { reason: r.reason, total: 0, ...empty() };
      byReason.set(r.reason, b);
    }
    b.total++;
    add(b, r, currency);
  }
  const out = [...byReason.values()];
  out.forEach(rate);
  return out.sort((a, b) => b.total - a.total || a.reason.localeCompare(b.reason));
}

/** "Nov 2026" for "2026-11". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
