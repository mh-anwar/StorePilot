// Outcome emails: "you won" / "you lost", one digest per shop per run.
//
// Banks decide a dispute 60 to 75 days after the response goes in, long after
// the merchant stopped looking. Sync only logs the result in the activity
// feed, so without this email the merchant never hears that money came back
// (or didn't). A win says how much came back and the total for the year, and
// asks for a review when SHOPIFY_APP_STORE_URL is set. A loss says plainly what
// the bank decided, which evidence was weak or missing (from the stored
// assessment), and one thing that helps next time. It never blames anyone.
//
// Sent by the hourly email run (scheduler.server.ts) under its lease, on every
// plan, to installed non-demo shops with at least one email switch on (like
// the welcome email). Only outcomes decided after the shop installed StorePilot
// and within the last 30 days count, so the first import never mails old
// results. Dispute.outcomeEmailedAt is set after Resend accepts the email (or
// refuses the address for good); the send carries an idempotency key built
// from the shop and its dispute ids, so a crash between the two doesn't send
// it twice.

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../../db.server";
import { logActivity } from "../context.server";
import { formatMoney, reasonLabel } from "../disputes/evidence";
import { moneyWithOthers, sumByCurrency, type CurrencyAmount } from "../disputes/money";
import { parseJson } from "../disputes/records.server";
import type { Assessment, DisputeReason, EvidenceItem } from "../disputes/types";
import type { Lease } from "../job-lock.server";
import { disputeUrl, manageLine } from "./deadlines.server";
import { emailConfigured, emailFailureText, sendEmail } from "./email.server";
import { formatShopDate, shopMonthKey, startOfShopMonth } from "../shop-time";

/** Outcomes older than this are never emailed (a late first sync, a long outage). */
export const OUTCOME_WINDOW_DAYS = 30;
/** At most this many weak or missing items are named per lost dispute. */
const MAX_GAPS = 3;

/**
 * Same disputes to the same address, same key, so a retried send is dropped
 * by Resend. The address is in the hash for the reason given at
 * alertIdempotencyKey: a reused key with a different body reads as "already sent".
 */
export function outcomeIdempotencyKey(shopId: string, disputeIds: string[], to: string): string {
  const ids = [...disputeIds].sort().join(",");
  return `outcome/${shopId}/${createHash("sha256").update(`${to.trim().toLowerCase()}|${ids}`).digest("hex").slice(0, 32)}`;
}

export interface OutcomeItem {
  id: string;
  status: "WON" | "LOST";
  orderName: string | null;
  reason: string;
  amountCents: number;
  currencyCode: string;
  finalizedOn: Date;
  /** Whether a response reached the bank (Dispute.evidenceSentOn). */
  answered: boolean;
  /**
   * A win StorePilot had a hand in: one of its drafts was submitted to the bank.
   * Only these count toward "Recovered with StorePilot" and the review ask; a
   * response sent in Shopify admin (or before install) is just a win.
   */
  viaStorePilot?: boolean;
  /**
   * The merchant chose not to fight it (Dispute.decision ACCEPT) and sent nothing.
   * Not "nobody answered": accepting is a fair choice, so no prevention tip either.
   */
  accepted?: boolean;
  /** Weak or missing evidence items from the stored assessment, most important first. */
  gaps: Array<{ key: string; label: string; status: "weak" | "missing" }>;
}

export interface OutcomeFacts {
  currencyCode: string;
  /** Won this calendar year (in the shop's zone) with a StorePilot draft submitted, in the shop's currency, other currencies apart. */
  yearCents: number;
  yearOther: CurrencyAmount[];
  year: number;
  /** The shop's time zone for "decided Jul 5, 2026"; null = UTC. */
  zone?: string | null;
  /** App Store listing, for the review line. Left out when not set. */
  reviewUrl: string | null;
}

/** What helps next time, per evidence item key. Phrased as a habit, never as a fault. */
const PREVENTION: Record<string, string> = {
  delivery:
    "Ship with tracking and add the tracking number to every fulfillment in Shopify. Proof of delivery is what banks weigh most.",
  tracking: "Add the tracking number to every fulfillment in Shopify, so the next response can show where the parcel went.",
  digital_delivery:
    "Mark digital orders fulfilled in Shopify when the download or code is sent, and keep download or sign-in records.",
  address_match:
    "For larger orders where the shipping address doesn't match the card's billing address, check with the customer before you ship.",
  avs: "For larger orders where the card's address check fails, check with the customer before you ship.",
  cvv: "For larger orders where the card's security code check fails, check with the customer before you ship.",
  ip: "Encourage customers to check out with an account, so each order has sign-in and IP records.",
  visa_ce3: "Encourage customers to check out with an account, so repeat orders on the same card can be matched.",
  risk: "Review orders Shopify marks as high risk before you ship them.",
  history: "Keep the emails and chats you have with customers about their orders. They can go in the response as your notes for the bank.",
  communication:
    "Keep the emails and chats you have with customers about their orders. They can go in the response as your notes for the bank.",
  refund_policy: "Publish a clear refund policy in Shopify (Settings, then Policies), so every response can include it.",
  shipping_policy: "Publish a clear shipping policy in Shopify (Settings, then Policies), so every response can include it.",
  terms: "Publish terms of service with your cancellation rules in Shopify (Settings, then Policies).",
  refund: "Record every refund on the order in Shopify, so the response shows what the customer already got back.",
  returns: "Handle returns inside Shopify, so the record of what came back and when is on the order.",
  product: "Give products clear descriptions, SKUs and variant names in Shopify, so the response can say exactly what was sold.",
};

const NO_RESPONSE_TIP =
  "Answer before the deadline: a dispute with no response is closed as lost. Keep deadline alerts on and check that the address in settings is one you read.";
const GENERAL_TIP =
  "Banks don't always say why. Shipping with tracking and keeping your refund and shipping policies published gives the next response the most to work with.";

/** The one thing to do next time for this lost dispute. */
export function preventionTip(item: Pick<OutcomeItem, "answered" | "gaps">): string {
  if (!item.answered) return NO_RESPONSE_TIP;
  for (const gap of item.gaps) {
    const tip = PREVENTION[gap.key];
    if (tip) return tip;
  }
  return GENERAL_TIP;
}

/** Weak or missing items, heaviest first; strong items and an unreadable assessment give none. */
export function evidenceGaps(checklist: EvidenceItem[] | undefined | null): OutcomeItem["gaps"] {
  return (checklist ?? [])
    .filter((i): i is EvidenceItem & { status: "weak" | "missing" } => i.status === "weak" || i.status === "missing")
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (a.status === "missing" ? -1 : 1) - (b.status === "missing" ? -1 : 1))
    .slice(0, MAX_GAPS)
    .map((i) => ({ key: i.key, label: i.label, status: i.status }));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const onOrder = (orderName: string | null) => (orderName ? `order ${orderName}` : "a dispute with no order");
const day = (d: Date, zone?: string | null) => formatShopDate(d, zone);

export function outcomeEmail(shopName: string, shopDomain: string, items: OutcomeItem[], f: OutcomeFacts) {
  const byDate = [...items].sort((a, b) => a.finalizedOn.getTime() - b.finalizedOn.getTime());
  const won = byDate.filter((d) => d.status === "WON");
  const lost = byDate.filter((d) => d.status === "LOST");
  const wonSum = sumByCurrency(won, f.currencyCode);
  const wonMoney = moneyWithOthers(wonSum.cents, f.currencyCode, wonSum.other);

  let subject: string;
  if (won.length && lost.length) {
    subject = `Dispute results: ${wonMoney} won back, ${plural(lost.length, "dispute")} lost`;
  } else if (won.length === 1) {
    subject = `You won ${formatMoney(won[0].amountCents, won[0].currencyCode)} back on ${onOrder(won[0].orderName)}`;
  } else if (won.length) {
    subject = `You won ${won.length} disputes: ${wonMoney} back`;
  } else if (lost.length === 1) {
    subject = `The bank decided the dispute on ${onOrder(lost[0].orderName)}`;
  } else {
    subject = `The bank decided ${lost.length} disputes`;
  }

  const lines = [`Hi ${shopName},`, "", "Banks have decided disputes on your store.", ""];
  if (won.length) {
    lines.push(won.length === 1 ? "Won:" : `Won (${won.length}):`);
    for (const d of won) {
      lines.push(
        `- You won ${formatMoney(d.amountCents, d.currencyCode)} back on ${onOrder(d.orderName)} (${reasonLabel(d.reason as DisputeReason)}), decided ${day(d.finalizedOn, f.zone)}.`,
        `  ${disputeUrl(shopDomain, d.id)}`,
      );
    }
    // Only wins StorePilot submitted are "with StorePilot", and only those earn a review ask.
    if (f.yearCents > 0 || f.yearOther.length) {
      const yearTotal = moneyWithOthers(f.yearCents, f.currencyCode, f.yearOther);
      lines.push("", `Recovered with StorePilot in ${f.year} so far: ${yearTotal}.`);
    }
    if (f.reviewUrl && won.some((d) => d.viaStorePilot)) {
      lines.push(
        "",
        `If StorePilot helped, a short review on the Shopify App Store helps other merchants find it: ${f.reviewUrl}`,
      );
    }
    lines.push("");
  }
  if (lost.length) {
    lines.push(lost.length === 1 ? "Lost:" : `Lost (${lost.length}):`);
    for (const d of lost) {
      if (d.accepted) {
        lines.push(
          `- ${onOrder(d.orderName).replace(/^./, (c) => c.toUpperCase())} (${reasonLabel(d.reason as DisputeReason)}). You chose not to fight this one; it closed on ${day(d.finalizedOn, f.zone)} and ${formatMoney(d.amountCents, d.currencyCode)} stays with the cardholder.`,
          `  ${disputeUrl(shopDomain, d.id)}`,
        );
        continue;
      }
      const decided = d.answered
        ? `The bank decided for the cardholder on ${day(d.finalizedOn, f.zone)}, so ${formatMoney(d.amountCents, d.currencyCode)} stays with them.`
        : `No response reached the bank before the deadline, so it closed as lost on ${day(d.finalizedOn, f.zone)} and ${formatMoney(d.amountCents, d.currencyCode)} stays with the cardholder.`;
      lines.push(`- ${onOrder(d.orderName).replace(/^./, (c) => c.toUpperCase())} (${reasonLabel(d.reason as DisputeReason)}). ${decided}`);
      if (d.gaps.length) {
        lines.push(`  Weak or missing in the evidence: ${d.gaps.map((g) => `${g.label} (${g.status})`).join(", ")}.`);
      }
      lines.push(`  Next time: ${preventionTip(d)}`, `  ${disputeUrl(shopDomain, d.id)}`);
    }
    lines.push("");
  }
  lines.push(manageLine(shopDomain));
  return { subject, text: lines.join("\n") };
}

/** Only what toItem reads: the order snapshot and other JSON stay in the database. */
const OUTCOME_SELECT = {
  id: true,
  status: true,
  orderName: true,
  reason: true,
  amountCents: true,
  currencyCode: true,
  finalizedOn: true,
  evidenceSentOn: true,
  decision: true,
  assessment: true,
  _count: { select: { drafts: { where: { submittedAt: { not: null } } } } },
} as const satisfies Prisma.DisputeSelect;
type OutcomeRow = Prisma.DisputeGetPayload<{ select: typeof OUTCOME_SELECT }>;

function toItem(d: OutcomeRow): OutcomeItem {
  const answered = Boolean(d.evidenceSentOn);
  const accepted = !answered && d.decision === "ACCEPT";
  return {
    id: d.id,
    status: d.status === "WON" ? "WON" : "LOST",
    orderName: d.orderName,
    reason: d.reason,
    amountCents: d.amountCents,
    currencyCode: d.currencyCode,
    finalizedOn: d.finalizedOn!,
    answered,
    accepted,
    viaStorePilot: d.status === "WON" && d._count.drafts > 0,
    gaps: d.status === "LOST" && !accepted ? evidenceGaps(parseJson<Assessment>(d.assessment)?.checklist) : [],
  };
}

export interface OutcomeRunResult {
  skipped?: string;
  emails: number;
  failures: number;
}

export async function runOutcomeEmails(now = new Date(), opts: { lease?: Lease } = {}): Promise<OutcomeRunResult> {
  const result: OutcomeRunResult = { emails: 0, failures: 0 };
  if (!emailConfigured()) return { ...result, skipped: "email not configured" };
  const since = new Date(now.getTime() - OUTCOME_WINDOW_DAYS * 86_400_000);
  const reviewUrl = process.env.SHOPIFY_APP_STORE_URL?.trim() || null;

  const shops = await prisma.shop.findMany({
    where: {
      uninstalledAt: null,
      isDemo: false,
      // A merchant who switched every email off gets none, these included.
      OR: [{ deadlineAlerts: true }, { monthlySummary: true }],
      disputes: {
        some: { status: { in: ["WON", "LOST"] }, outcomeEmailedAt: null, finalizedOn: { gte: since, lte: now } },
      },
    },
  });
  for (const shop of shops) {
    if (opts.lease && !(await opts.lease.extend({ ifOlderThanMs: 60_000 }))) {
      result.skipped = "lease lost";
      break;
    }
    // No address: try again next hour (until the outcome ages out of the window).
    const to = (shop.alertEmail ?? shop.email ?? "").trim();
    if (!to) continue;
    const after = shop.installedAt > since ? shop.installedAt : since;
    const rows = await prisma.dispute.findMany({
      where: {
        shopId: shop.id,
        status: { in: ["WON", "LOST"] },
        outcomeEmailedAt: null,
        // Decided after install: the first import never mails old results.
        finalizedOn: { gt: after, lte: now },
      },
      orderBy: { finalizedOn: "asc" },
      select: OUTCOME_SELECT,
    });
    if (!rows.length) continue;
    const items = rows.map(toItem);
    const ids = items.map((i) => i.id);

    // Wins this year since install that StorePilot submitted: the others weren't its doing.
    const shopYear = Number(shopMonthKey(now, shop.timezone).slice(0, 4));
    const yearStart = startOfShopMonth(`${shopYear}-01`, shop.timezone);
    const wonThisYear = await prisma.dispute.findMany({
      where: {
        shopId: shop.id,
        status: "WON",
        finalizedOn: { gte: yearStart, lte: now },
        AND: [{ finalizedOn: { gt: shop.installedAt } }],
        drafts: { some: { submittedAt: { not: null } } },
      },
      select: { amountCents: true, currencyCode: true },
    });
    const year = sumByCurrency(wonThisYear, shop.currencyCode);
    const { subject, text } = outcomeEmail(shop.name ?? shop.domain, shop.domain, items, {
      currencyCode: shop.currencyCode,
      yearCents: year.cents,
      yearOther: year.other,
      year: shopYear,
      zone: shop.timezone,
      reviewUrl,
    });

    const markSent = () =>
      // Conditional, so an overlapping run can't stamp them twice.
      prisma.dispute.updateMany({
        where: { shopId: shop.id, id: { in: ids }, outcomeEmailedAt: null },
        data: { outcomeEmailedAt: now },
      });
    const sent = await sendEmail({ to, subject, text, idempotencyKey: outcomeIdempotencyKey(shop.id, ids, to) });
    const what = `${plural(items.length, "dispute")} decided by the bank`;
    if (!sent.sent) {
      result.failures++;
      console.warn(`[outcome] ${shop.domain}: ${sent.reason}`);
      if (sent.permanent) {
        // A rejected address won't start working by itself; the results are in the app.
        await markSent();
        await logActivity(shop.id, "alerted", `Couldn't email the results of ${what} to ${to}: ${emailFailureText(sent)}.`, {
          actor: "system",
          meta: { disputes: ids, reason: sent.reason },
        });
      }
      continue;
    }
    result.emails++;
    await markSent();
    await logActivity(shop.id, "alerted", `Emailed the results of ${what} to ${to}.`, {
      actor: "system",
      meta: { disputes: ids },
    });
  }
  return result;
}
