// Prevention insights: what the shop's disputes have in common, and one thing
// to change for each pattern. Pure: rows in, insights out. Client-safe.
//
// Money is grouped per currency and never added across currencies. Product,
// country, channel and order-age figures come from evidence pack snapshots,
// so they only cover disputes that have a pack; the page says so.

import { guideForReason, guideBySlug, guidePath } from "../guides";
import { formatMoney, reasonLabel } from "./evidence";
import { isAnsweredOutcome } from "./stats";
import type { DisputeReason, OrderSnapshot } from "./types";

/** How far back the page looks. */
export const INSIGHTS_MONTHS = 12;

/** The parts of an evidence pack snapshot the insights read. */
export type InsightSnapshot = Pick<OrderSnapshot, "createdAt"> &
  Partial<Pick<OrderSnapshot, "orderName" | "sourceName" | "customer" | "shippingAddress" | "lineItems">>;

export interface InsightRow {
  id: string;
  status: string;
  reason: string;
  amountCents: number;
  currencyCode: string;
  initiatedAt: Date | string;
  orderName: string | null;
  customerId: string | null;
  /** When evidence went to the bank; null when nobody answered (left out of win rates). */
  evidenceSentOn: Date | string | null;
  snapshot: InsightSnapshot | null;
}

/** One thing to change, in plain words, and the guide that explains it. */
export interface InsightAction {
  text: string;
  href: string;
  linkText: string;
}

export interface Amount {
  currencyCode: string;
  cents: number;
  count: number;
}

export interface ReasonMix {
  reason: string;
  label: string;
  count: number;
  /** One entry per currency, most disputes first. Never summed across currencies. */
  amounts: Amount[];
}

export interface ReasonWinRate {
  reason: string;
  label: string;
  won: number;
  lost: number;
  /** 0..100 of won + lost, null when none were decided. */
  winRate: number | null;
}

export interface RepeatDisputer {
  /** Disputes from this customer in the window. */
  count: number;
  orders: Array<{ disputeId: string; orderName: string }>;
}

export interface CountRow {
  label: string;
  count: number;
}

export interface Insights {
  months: number;
  /** Disputes opened in the window. */
  total: number;
  /** Of those, how many have an evidence pack (the base for products, places and timing). */
  withPack: number;
  reasons: { rows: ReasonMix[]; action: InsightAction | null };
  repeat: { rows: RepeatDisputer[]; action: InsightAction | null };
  products: { rows: CountRow[]; action: InsightAction | null };
  places: { countries: CountRow[]; channels: CountRow[]; action: InsightAction | null };
  timing: { medianDays: number | null; sample: number; action: InsightAction | null };
  winRates: { rows: ReasonWinRate[]; action: InsightAction | null };
}

const DAY = 86_400_000;
const time = (v: Date | string) => new Date(v).getTime();

function guideLink(slug: string): Pick<InsightAction, "href" | "linkText"> {
  const g = guideBySlug(slug);
  return { href: g ? guidePath(g) : "/guides", linkText: "Read the guide" };
}

/** The guide for a reason, or the prevention guide when there isn't one. */
function reasonGuideSlug(reason: string): string {
  return guideForReason(reason)?.slug ?? "prevent-chargebacks";
}

function act(text: string, slug: string): InsightAction {
  return { text, ...guideLink(slug) };
}

const labelOf = (reason: string) => reasonLabel(reason as DisputeReason);

/**
 * A round amount under most of these orders: the median amount, rounded down
 * to 50 in the currency's units, at least 50. "$150.00" for a $180 median.
 */
export function signatureThreshold(amounts: number[], currencyCode: string): string {
  const sorted = [...amounts].sort((a, b) => a - b);
  const mid = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  const cents = Math.max(5000, Math.floor(mid / 5000) * 5000);
  return formatMoney(cents, currencyCode || "USD");
}

/**
 * The prevention step for the most common reason. `rows` are that reason's
 * disputes, for amounts (signature threshold).
 */
export function reasonAction(reason: string, rows: Array<Pick<InsightRow, "amountCents" | "currencyCode">> = []): InsightAction {
  const slug = reasonGuideSlug(reason);
  switch (reason) {
    case "PRODUCT_NOT_RECEIVED": {
      // Threshold from the most common currency among these disputes.
      const byCurrency = new Map<string, number[]>();
      for (const r of rows) byCurrency.set(r.currencyCode, [...(byCurrency.get(r.currencyCode) ?? []), r.amountCents]);
      const [code, amounts] = [...byCurrency.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? ["USD", []];
      return act(
        `Ask for a signature on delivery for orders over ${signatureThreshold(amounts, code)}, and send tracking with every shipment.`,
        slug,
      );
    }
    case "UNRECOGNIZED":
      return act(
        "Set the statement descriptor in your Shopify Payments settings to your store name or domain, so customers recognize the charge.",
        slug,
      );
    case "FRAUDULENT":
    case "DEBIT_NOT_AUTHORIZED":
      return act(
        "Hold orders Shopify marks medium or high risk, or where the AVS or CVV check failed, and check them before you ship.",
        slug,
      );
    case "PRODUCT_UNACCEPTABLE":
      return act(
        "Make photos, sizes and descriptions match what you ship, and put your return policy where customers can find it.",
        slug,
      );
    case "CREDIT_NOT_PROCESSED":
      return act("Send refunds you promise within a few days, and email the customer when the refund goes through.", slug);
    case "SUBSCRIPTION_CANCELLED":
      return act("Email customers before each renewal and put a cancel link in every renewal email.", slug);
    case "DUPLICATE":
      return act("Check for double orders before you ship, and refund a duplicate charge the same day.", slug);
    default:
      return act(
        "Put your support email on order confirmations and reply within a day, so customers come to you before their bank.",
        slug,
      );
  }
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function countRows(map: Map<string, number>, limit: number): CountRow[] {
  return [...map.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

const CHANNEL_LABEL: Record<string, string> = {
  web: "Online store",
  pos: "Point of sale",
  shopify_draft_order: "Draft orders",
  iphone: "Shopify mobile",
  android: "Shopify mobile",
};

/** "Online store" for "web"; other sales channels as Shopify names them. */
export function channelLabel(source: string): string {
  return CHANNEL_LABEL[source] ?? source.replace(/_/g, " ");
}

/** The first day of the window: `months` months before `now`. */
export function windowStart(now = new Date(), months = INSIGHTS_MONTHS): Date {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

export function buildInsights(all: InsightRow[], now = new Date()): Insights {
  const since = windowStart(now).getTime();
  const rows = all.filter((r) => time(r.initiatedAt) >= since && time(r.initiatedAt) <= now.getTime());
  const packed = rows.filter((r) => r.snapshot);

  // Reason mix: count and amount per currency.
  const byReason = new Map<string, InsightRow[]>();
  for (const r of rows) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r]);
  const reasonRows: ReasonMix[] = [...byReason.entries()]
    .map(([reason, list]) => {
      const amounts = new Map<string, Amount>();
      for (const r of list) {
        const code = (r.currencyCode || "").toUpperCase();
        const a = amounts.get(code) ?? { currencyCode: code, cents: 0, count: 0 };
        a.cents += r.amountCents;
        a.count++;
        amounts.set(code, a);
      }
      return {
        reason,
        label: labelOf(reason),
        count: list.length,
        amounts: [...amounts.values()].sort((a, b) => b.count - a.count || a.currencyCode.localeCompare(b.currencyCode)),
      };
    })
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  const top = reasonRows[0];

  // Repeat disputers: the same customer behind two or more disputes.
  const byCustomer = new Map<string, InsightRow[]>();
  for (const r of rows) {
    const id = r.customerId ?? r.snapshot?.customer?.id ?? null;
    if (id) byCustomer.set(id, [...(byCustomer.get(id) ?? []), r]);
  }
  const repeatRows: RepeatDisputer[] = [...byCustomer.values()]
    .filter((list) => list.length >= 2)
    .map((list) => ({
      count: list.length,
      orders: [...list]
        .sort((a, b) => time(a.initiatedAt) - time(b.initiatedAt))
        .map((r) => ({ disputeId: r.id, orderName: r.orderName ?? r.snapshot?.orderName ?? "No order" })),
    }))
    .sort((a, b) => b.count - a.count || a.orders[0].orderName.localeCompare(b.orders[0].orderName));

  // Products: how many disputes each product appears in (once per dispute).
  const products = new Map<string, number>();
  const productReasons = new Map<string, Map<string, number>>();
  for (const r of packed) {
    const titles = new Set((r.snapshot!.lineItems ?? []).map((li) => li.title.trim()).filter(Boolean));
    for (const t of titles) {
      bump(products, t);
      const m = productReasons.get(t) ?? new Map<string, number>();
      bump(m, r.reason);
      productReasons.set(t, m);
    }
  }
  const productRows = countRows(products, 5);

  // Where disputed orders come from.
  const countries = new Map<string, number>();
  const channels = new Map<string, number>();
  for (const r of packed) {
    const a = r.snapshot!.shippingAddress;
    const country = a?.country?.trim() || a?.countryCode?.trim();
    if (country) bump(countries, country);
    const source = r.snapshot!.sourceName?.trim();
    if (source) bump(channels, channelLabel(source));
  }
  const countryRows = countRows(countries, 5);
  const channelRows = countRows(channels, 5);

  // Days from order to dispute.
  const days = packed
    .map((r) => (time(r.initiatedAt) - time(r.snapshot!.createdAt)) / DAY)
    .filter((d) => Number.isFinite(d) && d >= 0);
  const mid = median(days);
  const medianDays = mid === null ? null : Math.round(mid);

  // Win rate by reason: answered, decided disputes only (isAnsweredOutcome),
  // the same figure as the inbox's Results and the dispute page benchmark.
  const winRows: ReasonWinRate[] = reasonRows
    .map(({ reason, label }) => {
      const list = byReason.get(reason)!.filter(isAnsweredOutcome);
      const won = list.filter((r) => r.status === "WON").length;
      const lost = list.filter((r) => r.status === "LOST").length;
      return { reason, label, won, lost, winRate: won + lost ? Math.round((won / (won + lost)) * 100) : null };
    })
    .filter((w) => w.won + w.lost > 0);

  return {
    months: INSIGHTS_MONTHS,
    total: rows.length,
    withPack: packed.length,
    reasons: { rows: reasonRows, action: top ? reasonAction(top.reason, byReason.get(top.reason)) : null },
    repeat: {
      rows: repeatRows,
      action: repeatRows.length
        ? act(
            "Tag these customers in Shopify and check their next orders before you ship. If a complaint is fair, refund before they go to their bank.",
            "prevent-chargebacks",
          )
        : null,
    },
    products: { rows: productRows, action: productRows.length ? productAction(productRows[0].label, productReasons) : null },
    places: {
      countries: countryRows,
      channels: channelRows,
      action: placesAction(countries.size, countryRows, channelRows),
    },
    timing: {
      medianDays,
      sample: days.length,
      action:
        medianDays === null
          ? null
          : medianDays <= 30
            ? act(
                "Most disputes come soon after the order. Send tracking when you ship and answer customer emails within a day in the first weeks.",
                "prevent-chargebacks",
              )
            : act(
                "Disputes can come months after the order. Keep tracking, delivery proof and customer emails for at least 120 days.",
                "deadlines",
              ),
    },
    winRates: { rows: winRows, action: winRateAction(winRows) },
  };
}

/**
 * We don't know the shop's own country, so a country is only singled out when
 * disputed orders went to more than one.
 */
function placesAction(countryCount: number, countryRows: CountRow[], channelRows: CountRow[]): InsightAction | null {
  if (countryCount >= 2) {
    return act(
      `Disputed orders shipped to ${countryCount} countries, most to ${countryRows[0].label}. On orders to a country you rarely ship to, check Shopify's fraud analysis and that the billing and shipping addresses match before you ship.`,
      "fraudulent",
    );
  }
  const channel = channelRows[0]?.label;
  if (channel && channel !== CHANNEL_LABEL.web) {
    return act(
      `Most disputed orders came through ${channel}. Send the same order confirmation, tracking and support email from there as from your online store.`,
      "prevent-chargebacks",
    );
  }
  if (!countryRows.length && !channelRows.length) return null;
  return act(
    "Send tracking and your support email with every order confirmation, so customers ask you before they ask their bank.",
    "prevent-chargebacks",
  );
}

/** The step for the most-disputed product, matched to why it gets disputed most. */
function productAction(title: string, productReasons: Map<string, Map<string, number>>): InsightAction {
  const reasons = productReasons.get(title);
  const reason = reasons ? countRows(reasons, 1)[0]?.label : undefined;
  switch (reason) {
    case "PRODUCT_UNACCEPTABLE":
      return act(`Check the listing for ${title}: photos, sizes and description should match what ships.`, "product-unacceptable");
    case "PRODUCT_NOT_RECEIVED":
      return act(`Ship ${title} with tracking, and ask for a signature on delivery for expensive orders.`, "product-not-received");
    case "FRAUDULENT":
    case "DEBIT_NOT_AUTHORIZED":
      return act(`Check orders for ${title} before you ship. Fraudsters pick items that resell easily.`, "fraudulent");
    default:
      return act(`Check the listing and delivery for ${title}: it shows up in more disputes than anything else.`, "prevent-chargebacks");
  }
}

/** For the reason the shop loses most (at least 2 decided): what that reason's guide says matters most. */
function winRateAction(rows: ReasonWinRate[]): InsightAction | null {
  const weakest = rows
    .filter((w) => w.won + w.lost >= 2 && w.winRate !== null && w.winRate < 50)
    .sort((a, b) => a.winRate! - b.winRate! || b.lost - a.lost)[0];
  if (!weakest) {
    return rows.length
      ? act("Keep answering before the deadline with evidence that fits the reason. Accept the cases you can't prove.", "deadlines")
      : null;
  }
  const guide = guideForReason(weakest.reason);
  const first = guide?.evidence[0]?.item;
  return act(
    first
      ? `You win ${weakest.winRate}% of ${weakest.label} disputes. Before you fight the next one, make sure you have: ${first.charAt(0).toLowerCase()}${first.slice(1)}.`
      : `You win ${weakest.winRate}% of ${weakest.label} disputes. Accept the ones without strong evidence and save the fee.`,
    reasonGuideSlug(weakest.reason),
  );
}

/** What a Free shop sees: the reason mix (top 3), no amounts' details beyond counts, no actions. */
export function previewInsights(full: Insights): Pick<Insights, "months" | "total"> & { reasons: Array<Pick<ReasonMix, "reason" | "label" | "count">> } {
  return {
    months: full.months,
    total: full.total,
    reasons: full.reasons.rows.slice(0, 3).map(({ reason, label, count }) => ({ reason, label, count })),
  };
}
