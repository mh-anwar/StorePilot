// Monthly summary email (every plan). Early each month, each store with any
// dispute activity last month gets one short email: disputes opened, responses
// sent, won and lost, money recovered, and anything still open. It's the
// reminder that StorePilot is working even in months nobody opens the app,
// and it names the money lost to disputes nobody answered.
//
// Shop.summaryMonth records the last month handled ("YYYY-MM"), so the hourly
// run sends at most one email per store per month and retries failed sends.
// Months are calendar months in UTC: the first run after 00:00 UTC on the 1st
// covers the month before. Like the deadline alerts, each send carries an
// idempotency key (shop + month), so a crash between sending and recording
// summaryMonth doesn't email the store twice.

import prisma from "../../db.server";
import { hasAllReminders, planFor, periodKey } from "../billing/plans";
import { logActivity } from "../context.server";
import { moneyWithOthers, sumByCurrency, totalParts, type CurrencyAmount } from "../disputes/money";
import type { Lease } from "../job-lock.server";
import { adminAppUrl, manageLine, summaryIdempotencyKey } from "./deadlines.server";
import { emailConfigured, sendEmail } from "./email.server";

export function previousMonth(now: Date): { start: Date; end: Date; key: string; label: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 1));
  const label = start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return { start, end, key: periodKey(start), label };
}

// Amounts (…Cents) are in the shop's currency only; disputes in other
// currencies are in the matching …Other list and named separately in the
// email, never added to the total.
export interface MonthSummary {
  opened: number;
  openedCents: number;
  openedOther: CurrencyAmount[];
  answered: number;
  won: number;
  wonCents: number;
  wonOther: CurrencyAmount[];
  lost: number;
  unanswered: number;
  unansweredCents: number;
  unansweredOther: CurrencyAmount[];
  openNow: number;
  currencyCode: string;
}

export async function summarize(
  shopId: string,
  currencyCode: string,
  start: Date,
  end: Date,
  now = new Date(),
): Promise<MonthSummary> {
  const inMonth = { gte: start, lt: end };
  const [opened, answered, finalized, openNow] = await Promise.all([
    prisma.dispute.findMany({ where: { shopId, initiatedAt: inMonth }, select: { amountCents: true, currencyCode: true } }),
    prisma.dispute.count({ where: { shopId, evidenceSentOn: inMonth } }),
    prisma.dispute.findMany({
      where: { shopId, finalizedOn: inMonth, status: { in: ["WON", "LOST"] } },
      select: { status: true, amountCents: true, currencyCode: true, evidenceSentOn: true },
    }),
    // Still answerable: not past its deadline, not sent, not accepted.
    prisma.dispute.count({
      where: {
        shopId,
        status: "NEEDS_RESPONSE",
        evidenceSentOn: null,
        redactedAt: null,
        OR: [{ evidenceDueBy: null }, { evidenceDueBy: { gt: now } }],
        AND: [{ OR: [{ decision: null }, { decision: { not: "ACCEPT" } }] }],
      },
    }),
  ]);
  const won = finalized.filter((d) => d.status === "WON");
  const lost = finalized.filter((d) => d.status === "LOST");
  const unanswered = lost.filter((d) => !d.evidenceSentOn);
  const openedSum = sumByCurrency(opened, currencyCode);
  const wonSum = sumByCurrency(won, currencyCode);
  const unansweredSum = sumByCurrency(unanswered, currencyCode);
  return {
    opened: opened.length,
    openedCents: openedSum.cents,
    openedOther: openedSum.other,
    answered,
    won: won.length,
    wonCents: wonSum.cents,
    wonOther: wonSum.other,
    lost: lost.length,
    unanswered: unanswered.length,
    unansweredCents: unansweredSum.cents,
    unansweredOther: unansweredSum.other,
    openNow,
    currencyCode,
  };
}

export function isQuiet(s: MonthSummary): boolean {
  return s.opened + s.answered + s.won + s.lost === 0;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summaryEmail(
  shopName: string,
  shopDomain: string,
  month: string,
  s: MonthSummary,
  plan: string,
  /** The shop's own deadline alert switch (Shop.deadlineAlerts). */
  alertsOn = true,
) {
  // "$264.00" or "$264.00, plus 1 dispute in EUR: €140.00"; never one sum across currencies.
  const money = (c: number, other: CurrencyAmount[] | undefined) => {
    const t = totalParts(c, s.currencyCode, other);
    return t.plus ? `${t.amount}, ${t.plus}` : t.amount;
  };
  const headline =
    s.wonCents > 0 || s.wonOther?.length
      ? `${moneyWithOthers(s.wonCents, s.currencyCode, s.wonOther)} recovered`
      : s.answered > 0
        ? `${plural(s.answered, "dispute")} answered`
        : s.opened > 0
          ? `${plural(s.opened, "new dispute")}`
          : `${plural(s.lost, "dispute")} closed`;
  const subject = `StorePilot in ${month}: ${headline}`;
  const lines = [
    `Hi ${shopName},`,
    "",
    `Here's what happened with your Shopify Payments disputes in ${month}.`,
    "",
    `- New disputes: ${s.opened}${s.opened ? ` (${money(s.openedCents, s.openedOther)})` : ""}`,
    `- Responses sent to the bank: ${s.answered}`,
    `- Won: ${s.won}${s.won ? ` (${money(s.wonCents, s.wonOther)} back in your account)` : ""}`,
    `- Lost: ${s.lost}`,
  ];
  if (s.unanswered) {
    lines.push(
      "",
      `${plural(s.unanswered, "dispute")} (${money(s.unansweredCents, s.unansweredOther)}) closed as lost without a response.` +
        (!alertsOn
          ? " Deadline alerts are off. Turn them on in Settings to get an email when a dispute arrives and before it expires."
          : hasAllReminders(planFor(plan))
            ? " Deadline alerts are on, so check that the alert address in Settings is one you read."
            : " Deadline alerts are on (an email when a dispute arrives and on its last day), so check that the alert address in Settings is one you read. Growth adds reminders 7 and 3 days before the deadline."),
    );
  }
  if (s.openNow) {
    lines.push("", `${plural(s.openNow, "dispute")} still ${s.openNow === 1 ? "needs" : "need"} a response: ${adminAppUrl(shopDomain)}`);
  }
  lines.push("", manageLine(shopDomain));
  return { subject, text: lines.join("\n") };
}

export interface SummaryRunResult {
  skipped?: string;
  emails: number;
  quiet: number;
  failures: number;
}

export async function runMonthlySummaries(now = new Date(), opts: { lease?: Lease } = {}): Promise<SummaryRunResult> {
  const result: SummaryRunResult = { emails: 0, quiet: 0, failures: 0 };
  if (!emailConfigured()) return { ...result, skipped: "email not configured" };
  const month = previousMonth(now);

  const shops = await prisma.shop.findMany({
    where: {
      uninstalledAt: null,
      isDemo: false,
      monthlySummary: true,
      installedAt: { lt: month.end },
      OR: [{ summaryMonth: null }, { summaryMonth: { lt: month.key } }],
    },
  });
  const markDone = (shopId: string) =>
    // Conditional, so a slower overlapping run can't move it backwards.
    prisma.shop.updateMany({
      where: { id: shopId, OR: [{ summaryMonth: null }, { summaryMonth: { lt: month.key } }] },
      data: { summaryMonth: month.key },
    });
  for (const shop of shops) {
    if (opts.lease && !(await opts.lease.extend({ ifOlderThanMs: 60_000 }))) {
      result.skipped = "lease lost";
      break;
    }
    const to = (shop.alertEmail ?? shop.email ?? "").trim();
    const s = await summarize(shop.id, shop.currencyCode, month.start, month.end, now);
    if (!to || isQuiet(s)) {
      result.quiet++;
      await markDone(shop.id);
      continue;
    }
    const { subject, text } = summaryEmail(shop.name ?? shop.domain, shop.domain, month.label, s, shop.plan, shop.deadlineAlerts);
    const sent = await sendEmail({ to, subject, text, idempotencyKey: summaryIdempotencyKey(shop.id, month.key, to) });
    if (!sent.sent) {
      result.failures++;
      console.warn(`[summary] ${shop.domain}: ${sent.reason}`);
      if (sent.permanent) {
        // A rejected address won't start working by itself; don't retry it every hour all month.
        await markDone(shop.id);
        await logActivity(shop.id, "alerted", `Couldn't email the ${month.label} summary to ${to} (${sent.reason}).`, {
          actor: "system",
        });
      }
      continue;
    }
    result.emails++;
    await markDone(shop.id);
    await logActivity(shop.id, "alerted", `Emailed the ${month.label} summary to ${to}.`, { actor: "system" });
  }
  return result;
}
