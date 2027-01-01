// Win rate and money recovered, by month and by reason code, for the
// dashboard. Pure: rows in, numbers out. Money sums are in the shop's
// currency only; disputes in other currencies go in recoveredOther/lostOther
// (see money.ts) so amounts in different currencies are never added together.

import { addOther, isShopCurrency, moneyWithOthers, type CurrencyAmount } from "./money";

export interface OutcomeRow {
  /** The merchant's call (FIGHT | ACCEPT); an accepted loss isn't "didn't answer". */
  decision?: string | null;
  status: string;
  reason: string;
  amountCents: number;
  /** Missing means the shop's currency. */
  currencyCode?: string | null;
  initiatedAt: Date | string;
  finalizedOn: Date | string | null;
  /** When evidence went to the bank; null when nobody answered. */
  evidenceSentOn: Date | string | null;
}

/**
 * The one definition of an outcome that counts toward a win rate: the bank
 * decided (won or lost) a dispute that got a response. A dispute that expired
 * unanswered says nothing about how well responses work, so the inbox, the
 * Results tables, Insights and the dispute page benchmark all leave it out
 * and count it as "lost without a response" instead.
 */
export function isAnsweredOutcome(r: { status: string; evidenceSentOn: Date | string | null }): boolean {
  return (r.status === "WON" || r.status === "LOST") && Boolean(r.evidenceSentOn);
}

export interface OutcomeBucket {
  /** Answered disputes won and lost (isAnsweredOutcome); the win rate is of these. */
  won: number;
  lost: number;
  /** Lost without a response: not in won, lost or the win rate. */
  unanswered: number;
  /** Won amount in the shop's currency (every win, answered or not). */
  recoveredCents: number;
  /** Lost amount in the shop's currency (every loss, answered or not). */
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
  return { won: 0, lost: 0, unanswered: 0, recoveredCents: 0, lostCents: 0, recoveredOther: [], lostOther: [], winRate: null };
}

function add(b: OutcomeBucket, r: OutcomeRow, currency: string) {
  const answered = isAnsweredOutcome(r);
  if (r.status === "WON") {
    if (answered) b.won++;
    if (isShopCurrency(r.currencyCode, currency)) b.recoveredCents += r.amountCents;
    else addOther(b.recoveredOther, r.currencyCode ?? "", r.amountCents);
  } else if (r.status === "LOST") {
    if (answered) b.lost++;
    else if (r.decision !== "ACCEPT") b.unanswered++;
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

// ---------------------------------------------------------------------------
// Outcome benchmarks for the dispute page: how this shop has done on disputes
// of one reason it answered, which strong evidence went with wins, and the
// anonymized win rate across stores (only when enough stores contribute).

/** A cross-store win rate is shown only when this many different stores... */
export const BENCHMARK_MIN_SHOPS = 5;
/** ...and this many answered, decided disputes of the reason contribute. */
export const BENCHMARK_MIN_DECIDED = 20;

export interface HistoryRow extends OutcomeRow {
  /** The stored assessment's checklist (only key, label, status are read). */
  checklist?: Array<{ key: string; label: string; status: string }> | null;
}

export interface ItemOutcome {
  key: string;
  label: string;
  /** Answered, decided disputes where this item was strong. */
  withWon: number;
  withLost: number;
  /** Answered, decided disputes with a checklist where it was weak or missing. */
  withoutWon: number;
  withoutLost: number;
}

export interface ReasonHistory {
  reason: string;
  /** Disputes of this reason the shop sent evidence for. */
  answered: number;
  /** Of the answered ones: decided by the bank, and still waiting. */
  won: number;
  lost: number;
  pending: number;
  /** 0..100 of answered won + lost, null when none decided. */
  winRate: number | null;
  /** Lost without any evidence sent, not counting ones the merchant chose to accept. */
  unansweredLost: number;
  /** Answered and won, in the shop's currency; other currencies apart (never added together). */
  recoveredCents: number;
  recoveredOther: CurrencyAmount[];
  /** Per checklist item, most decided disputes first. */
  byItem: ItemOutcome[];
}

const PENDING = new Set(["NEEDS_RESPONSE", "UNDER_REVIEW"]);

/** The shop's own record on one reason. `rows` may hold other reasons; they are skipped. */
export function reasonHistory(rows: HistoryRow[], reason: string, currency = ""): ReasonHistory {
  const h: ReasonHistory = {
    reason,
    answered: 0,
    won: 0,
    lost: 0,
    pending: 0,
    winRate: null,
    unansweredLost: 0,
    recoveredCents: 0,
    recoveredOther: [],
    byItem: [],
  };
  const items = new Map<string, ItemOutcome>();
  for (const r of rows) {
    if (r.reason !== reason) continue;
    if (!r.evidenceSentOn) {
      if (r.status === "LOST" && r.decision !== "ACCEPT") h.unansweredLost++;
      continue;
    }
    h.answered++;
    const decided = r.status === "WON" || r.status === "LOST";
    if (r.status === "WON") {
      h.won++;
      if (isShopCurrency(r.currencyCode, currency)) h.recoveredCents += r.amountCents;
      else addOther(h.recoveredOther, r.currencyCode ?? "", r.amountCents);
    } else if (r.status === "LOST") h.lost++;
    else if (PENDING.has(r.status)) h.pending++;
    if (!decided || !r.checklist) continue;
    for (const item of r.checklist) {
      let o = items.get(item.key);
      if (!o) {
        o = { key: item.key, label: item.label, withWon: 0, withLost: 0, withoutWon: 0, withoutLost: 0 };
        items.set(item.key, o);
      }
      const strong = item.status === "strong";
      if (r.status === "WON") {
        if (strong) o.withWon++;
        else o.withoutWon++;
      } else if (strong) o.withLost++;
      else o.withoutLost++;
    }
  }
  h.winRate = h.won + h.lost ? Math.round((h.won / (h.won + h.lost)) * 100) : null;
  const decidedOf = (o: ItemOutcome) => o.withWon + o.withLost + o.withoutWon + o.withoutLost;
  h.byItem = [...items.values()].sort((a, b) => decidedOf(b) - decidedOf(a) || a.key.localeCompare(b.key));
  return h;
}

/** Counts of answered, decided disputes of one reason, grouped per store and status (no amounts). */
export interface StoreOutcomeCount {
  shopId: string;
  status: string;
  count: number;
}

export interface CrossStoreRate {
  reason: string;
  /** 0..100 across stores. */
  winRate: number;
  /** How many answered, decided disputes the rate is based on. */
  decided: number;
}

/**
 * The anonymized win rate on one reason across stores, or null unless at
 * least BENCHMARK_MIN_SHOPS stores and BENCHMARK_MIN_DECIDED decided disputes
 * contribute. Returns no store ids or amounts. Callers pass only answered
 * disputes of non-demo stores.
 */
export function crossStoreRate(counts: StoreOutcomeCount[], reason: string): CrossStoreRate | null {
  const shops = new Set<string>();
  let won = 0, lost = 0;
  for (const c of counts) {
    if (c.count <= 0) continue;
    if (c.status === "WON") won += c.count;
    else if (c.status === "LOST") lost += c.count;
    else continue;
    shops.add(c.shopId);
  }
  const decided = won + lost;
  if (shops.size < BENCHMARK_MIN_SHOPS || decided < BENCHMARK_MIN_DECIDED) return null;
  return { reason, winRate: Math.round((won / decided) * 100), decided };
}

/** What the dispute page's benchmark box gets from the loader. */
export interface DisputeBenchmark {
  reason: string;
  reasonLabel: string;
  /** The shop's currency, for own.recoveredCents. */
  currencyCode: string;
  own: ReasonHistory;
  network: CrossStoreRate | null;
}

export interface BenchmarkLines {
  /** The shop's own record; empty when nothing of this reason was decided. */
  own: string[];
  /** Strong evidence and how it went, e.g. "Delivery confirmation: 3 of 3 won when you had it." */
  items: string[];
  /** The anonymized cross-store line, or null. */
  network: string | null;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The benchmark box's sentences. `current` is this dispute's checklist: items
 * on it come first, and each says whether this dispute has the item. At most
 * `maxItems` item lines.
 */
export function benchmarkLines(
  b: DisputeBenchmark,
  current?: Array<{ key: string; status: string }> | null,
  maxItems = 3,
): BenchmarkLines {
  const h = b.own;
  const label = `"${b.reasonLabel}"`;
  const own: string[] = [];
  const decided = h.won + h.lost;
  if (decided) {
    const waiting = h.pending ? `, and ${h.pending} ${plural(h.pending, "is", "are")} still with the bank` : "";
    own.push(`You've won ${h.won} of ${decided} ${label} ${plural(decided, "dispute", "disputes")} you answered${waiting}.`);
    if (h.won && (h.recoveredCents || h.recoveredOther.length)) {
      own.push(`That's ${moneyWithOthers(h.recoveredCents, b.currencyCode, h.recoveredOther)} kept.`);
    }
  }
  if (h.unansweredLost) {
    own.push(
      `${decided ? "And you" : "You"} lost ${h.unansweredLost} ${plural(h.unansweredLost, "dispute", "disputes")} of this kind you didn't answer.`,
    );
  }
  const mine = new Map((current ?? []).map((i) => [i.key, i.status]));
  const items = h.byItem
    .filter((o) => o.withWon + o.withLost > 0)
    .sort((x, y) => Number(mine.has(y.key)) - Number(mine.has(x.key)))
    .slice(0, maxItems)
    .map((o) => {
      const status = mine.get(o.key);
      const here = status === undefined ? "" : status === "strong" ? " This one has it." : " This one doesn't yet.";
      return `${o.label}: ${o.withWon} of ${o.withWon + o.withLost} won when you had it.${here}`;
    });
  const network = b.network
    ? `Across stores using StorePilot, ${b.network.winRate}% of answered ${label} disputes were won (${b.network.decided} decided).`
    : null;
  return { own, items, network };
}
