// Deadline alert emails (every plan).
//
// A dispute that nobody answers is closed as lost, and the merchant usually
// finds out weeks later. This sends one digest per shop when a dispute is new
// and again as its deadline comes within 7, 3 and 1 days (see alertStage in
// disputes/deadline.ts). Free stores get the arrival email and the last-day
// one; Growth and Pro get every reminder (Plan.alertStages, planAlertStage).
// Each dispute remembers the smallest threshold already emailed
// (Dispute.alertStage), so a run can repeat every hour without sending
// duplicates.
//
// Exactly-once, as far as email allows: the run holds a database lease (see
// scheduler.server.ts), so two runs never overlap. Within a run, the stages are
// recorded after Resend accepts the email. A crash between the two would leave
// the stages unrecorded and the next run would send again, so every digest
// carries an idempotency key built from the shop and its dispute/stage pairs;
// Resend drops the repeat (keys last 24 hours, runs are hourly). Recording
// before sending would turn that crash into a silently skipped alert instead,
// which costs the merchant more than a duplicate would.

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../../db.server";
import { hasAllReminders, planAlertStage, planFor, type Plan } from "../billing/plans";
import { logActivity } from "../context.server";
import { formatMoney, reasonLabel } from "../disputes/evidence";
import type { DisputeReason } from "../disputes/types";
import { alertStage, deadlinePhrase, dueByText, hoursLeft } from "../disputes/deadline";
import type { Lease } from "../job-lock.server";
import { emailConfigured, emailFailureText, sendEmail } from "./email.server";

/** A link into the embedded app. /admin/apps/<client id> redirects to it in the new admin. */
export function adminAppUrl(shopDomain: string, path = ""): string {
  const key = process.env.SHOPIFY_API_KEY;
  return key ? `https://${shopDomain}/admin/apps/${key}/app${path}` : `https://${shopDomain}/admin/apps`;
}

/** Where the merchant turns emails on and off and changes the address. */
export function settingsUrl(shopDomain: string): string {
  return adminAppUrl(shopDomain, "/settings");
}

/** The last line of every StorePilot email. */
export function manageLine(shopDomain: string): string {
  return `Change the address or turn these emails off in StorePilot settings: ${settingsUrl(shopDomain)}`;
}

/** What Growth adds over Free, in one plain line. */
export const GROWTH_ADDS = "Growth adds reminders 7 and 3 days before, and AI-written drafts.";
/** The one line Free alert emails carry about their plan. */
export const FREE_ALERTS_NOTE = `On the Free plan you get this email when a dispute arrives and one more on its last day. ${GROWTH_ADDS}`;

export function disputeUrl(shopDomain: string, disputeId: string): string {
  return adminAppUrl(shopDomain, `/disputes/${disputeId}`);
}

interface AlertItem {
  id: string;
  orderName: string | null;
  reason: string;
  amountCents: number;
  currencyCode: string;
  /** Whole hours left (see hoursLeft); the email words it with deadlinePhrase. */
  hoursLeft: number;
  /** "Dec 10, 11:59 PM EST", in the shop's zone. */
  dueBy?: string | null;
  stage: number;
  recommendation: string | null;
  /**
   * An evidence pack and a draft exist for this dispute. Only Pro drafts on
   * arrival (and only once its job has run); on Free and Growth nothing exists
   * until the merchant opens the dispute, so the email must not say it does.
   */
  prepared?: boolean;
}

/** What to do next, worded from what really exists: never "a draft is waiting" when none is. */
function nextStepLine(sorted: AlertItem[]): string {
  const ready = sorted.filter((d) => d.prepared).length;
  const tail = "edit anything, and submit. Nothing is sent until you do.";
  if (ready === sorted.length) return `The evidence pack and a draft are waiting in StorePilot. Review it, ${tail}`;
  if (ready === 0) {
    return `Open ${sorted.length === 1 ? "it" : "each one"} in StorePilot to gather the evidence and draft a response. Review it, ${tail}`;
  }
  return `An evidence pack and a draft are waiting in StorePilot for ${ready} of them (marked above). Open the others to gather the evidence and draft a response. Review each one, ${tail}`;
}

export function digest(shopName: string, shopDomain: string, items: AlertItem[], plan: Plan) {
  const sorted = [...items].sort((a, b) => a.hoursLeft - b.hoursLeft);
  const first = sorted[0];
  // Only worth marking when the digest mixes prepared and unprepared disputes.
  const mixed = sorted.some((d) => d.prepared) && sorted.some((d) => !d.prepared);
  const subject =
    sorted.length === 1
      ? `Chargeback on ${first.orderName ?? "an order"} ${deadlinePhrase(first.hoursLeft)} (${formatMoney(first.amountCents, first.currencyCode)})`
      : `${sorted.length} chargebacks need a response, the first ${deadlinePhrase(first.hoursLeft)}`;
  const lines = sorted.map((d) => {
    const rec = d.recommendation ? ` StorePilot suggests: ${d.recommendation === "FIGHT" ? "fight" : d.recommendation === "ACCEPT" ? "accept" : "your call"}.` : "";
    const ready = mixed && d.prepared ? " Draft ready." : "";
    return [
      `- ${d.orderName ?? "No order"}: ${formatMoney(d.amountCents, d.currencyCode)}, ${reasonLabel(d.reason as DisputeReason)}, ${deadlinePhrase(d.hoursLeft)}${d.dueBy ? ` (by ${d.dueBy})` : ""}.${rec}${ready}`,
      `  ${disputeUrl(shopDomain, d.id)}`,
    ].join("\n");
  });
  const text = [
    `Hi ${shopName},`,
    "",
    sorted.length === 1
      ? "A Shopify Payments dispute on your store still needs a response:"
      : "These Shopify Payments disputes on your store still need a response:",
    "",
    ...lines,
    "",
    "If no evidence reaches the bank by the deadline, Shopify closes the dispute as lost and the chargeback fee is not returned.",
    nextStepLine(sorted),
    ...(sorted.every((d) => d.stage === 1) ? ["", "This is the last reminder before the deadline."] : []),
    ...(hasAllReminders(plan) ? [] : ["", FREE_ALERTS_NOTE]),
    "",
    manageLine(shopDomain),
  ].join("\n");
  return { subject, text };
}

/**
 * Same disputes at the same stages to the same address, same key, so a
 * retried send is dropped by Resend. The address is part of it: Resend answers
 * a reused key with a different body with 409, which we read as "already
 * sent", so a merchant who fixes a rejected address must get a new key.
 */
export function alertIdempotencyKey(shopId: string, items: Array<{ id: string; stage: number }>, to: string): string {
  const parts = items.map((i) => `${i.id}:${i.stage}`).sort().join(",");
  return `alert/${shopId}/${createHash("sha256").update(`${to.trim().toLowerCase()}|${parts}`).digest("hex").slice(0, 32)}`;
}

/** The monthly summary's key: shop, month and address (see alertIdempotencyKey). */
export function summaryIdempotencyKey(shopId: string, monthKey: string, to: string): string {
  return `summary/${shopId}/${monthKey}/${createHash("sha256").update(to.trim().toLowerCase()).digest("hex").slice(0, 16)}`;
}

export interface AlertRunResult {
  skipped?: string;
  shops: number;
  emails: number;
  disputes: number;
  failures: number;
  /** Arrival emails held back one run because the dispute's webhook job was still working. */
  waiting?: number;
}

/**
 * How long the first email about a dispute waits for its webhook job. The
 * webhook stores the dispute from the bare payload (no order name, no pack) and
 * a dispute.process job fills in the rest within seconds, or minutes when
 * Shopify is slow and it retries. An hourly run landing in between would say
 * "Chargeback on an order" and "No order", and record the stage, so no better
 * email would follow. Runs are an hour apart, so waiting costs one run at most.
 */
export const ARRIVAL_WAIT_MS = 15 * 60 * 1000;
/** DISPUTE_PROCESS in jobs/dispute-jobs.server.ts, repeated here so alerts don't import the job handlers. */
export const WEBHOOK_JOB_KIND = "dispute.process";

/** Shopify ids of this shop's disputes whose webhook job is queued or running. */
async function disputesInFlight(shopId: string): Promise<Set<string>> {
  const jobs = await prisma.job.findMany({
    where: { shopId, kind: WEBHOOK_JOB_KIND, status: { in: ["queued", "running"] } },
    select: { payload: true },
  });
  const ids = new Set<string>();
  for (const job of jobs) {
    try {
      const payload = JSON.parse(job.payload) as { shopifyId?: unknown };
      if (typeof payload.shopifyId === "string") ids.add(payload.shopifyId);
    } catch {
      // A payload the worker can't read either: it fails the job, nothing to wait for.
    }
  }
  return ids;
}

/**
 * An alert counts as overdue when the dispute reached a stage the plan emails
 * about this long ago and that stage still isn't recorded. Runs are hourly and
 * an arrival email waits at most ARRIVAL_WAIT_MS, so two hours means the
 * emails really aren't going out (provider down, key revoked, scheduler not
 * running), not that the next run simply hasn't come yet.
 */
export const OVERDUE_AFTER_MS = 2 * 60 * 60 * 1000;

/** True when this dispute's alert has been owed for over OVERDUE_AFTER_MS. */
export function alertOverdue(
  plan: Plan,
  d: { evidenceDueBy: Date | null; createdAt: Date; alertStage: number | null },
  now: Date,
): boolean {
  const then = new Date(now.getTime() - OVERDUE_AFTER_MS);
  if (d.createdAt > then) return false;
  return planAlertStage(plan, alertStage(d.evidenceDueBy, then), d.alertStage) !== null;
}

/** Answerable disputes, on every plan; shared by the run and the health check. */
function answerableWhere(now: Date) {
  return {
    status: "NEEDS_RESPONSE",
    evidenceSentOn: null,
    redactedAt: null,
    evidenceDueBy: { gt: now },
    OR: [{ decision: null }, { decision: { not: "ACCEPT" } }],
  } satisfies Prisma.DisputeWhereInput;
}

export interface AlertHealth {
  /** Email sending is configured on this server (without it nothing is owed). */
  configured: boolean;
  /** Deadline alerts owed for over two hours, across every shop. */
  overdue: number;
  /** How many shops those belong to. */
  shops: number;
}

/**
 * For /healthz: are deadline alerts actually going out? Counts only, no shop
 * names. Measured from what's owed, so it catches every cause (the provider
 * refusing us, a revoked key, a scheduler that stopped) on any instance.
 */
export async function alertHealth(now = new Date()): Promise<AlertHealth> {
  if (!emailConfigured()) return { configured: false, overdue: 0, shops: 0 };
  const rows = await prisma.dispute.findMany({
    where: {
      ...answerableWhere(now),
      shop: {
        uninstalledAt: null,
        isDemo: false,
        deadlineAlerts: true,
        OR: [{ alertEmail: { not: null } }, { email: { not: null } }],
      },
    },
    select: { shopId: true, evidenceDueBy: true, createdAt: true, alertStage: true, shop: { select: { plan: true } } },
  });
  const shops = new Set<string>();
  let overdue = 0;
  for (const r of rows) {
    if (!alertOverdue(planFor(r.shop.plan), r, now)) continue;
    overdue++;
    shops.add(r.shopId);
  }
  return { configured: true, overdue, shops: shops.size };
}

/** The activity line a merchant sees when their deadline alerts have been failing for a while. */
export const ALERTS_FAILING_PREFIX = "Deadline alert emails aren't going out";
/** At most one such line per shop in this window. */
const FAILING_NOTICE_EVERY_MS = 24 * 60 * 60 * 1000;

export async function runDeadlineAlerts(now = new Date(), opts: { lease?: Lease } = {}): Promise<AlertRunResult> {
  const result: AlertRunResult = { shops: 0, emails: 0, disputes: 0, failures: 0 };
  if (!emailConfigured()) return { ...result, skipped: "email not configured" };

  // What can still be answered; shops with none are skipped in the shop query itself.
  const answerable = answerableWhere(now);
  const shops = await prisma.shop.findMany({
    where: { uninstalledAt: null, isDemo: false, deadlineAlerts: true, disputes: { some: answerable } },
    select: { id: true, domain: true, name: true, plan: true, alertEmail: true, email: true, timezone: true },
  });
  for (const shop of shops) {
    // Keep the lease alive on long runs; stop if another instance took it over.
    if (opts.lease && !(await opts.lease.extend({ ifOlderThanMs: 60_000 }))) {
      result.skipped = "lease lost";
      break;
    }
    const plan = planFor(shop.plan);
    if (!plan.alertStages.length) continue;
    const to = (shop.alertEmail ?? shop.email ?? "").trim();
    if (!to) continue;
    result.shops++;

    const open = await prisma.dispute.findMany({
      where: { shopId: shop.id, ...answerable },
      // Only what the email needs: the pack itself (customer data) stays in the database.
      select: {
        id: true,
        shopifyId: true,
        orderId: true,
        createdAt: true,
        orderName: true,
        reason: true,
        amountCents: true,
        currencyCode: true,
        evidenceDueBy: true,
        alertStage: true,
        recommendation: true,
        snapshotAt: true,
        _count: { select: { drafts: true } },
      },
    });
    const items: AlertItem[] = [];
    let overdue = false;
    let inFlight: Set<string> | null = null;
    for (const d of open) {
      const hours = hoursLeft(d.evidenceDueBy, now);
      const stage = planAlertStage(plan, alertStage(d.evidenceDueBy, now), d.alertStage);
      if (stage === null || hours === null) continue;
      // The first email about a dispute that just arrived waits for its webhook
      // job (see ARRIVAL_WAIT_MS). Never on the last day: that one can't wait.
      if (d.alertStage === null && stage !== 1 && d.createdAt.getTime() > now.getTime() - ARRIVAL_WAIT_MS) {
        inFlight ??= await disputesInFlight(shop.id);
        if (inFlight.has(d.shopifyId) || (d.orderId !== null && d.orderName === null)) {
          result.waiting = (result.waiting ?? 0) + 1;
          continue;
        }
      }
      overdue ||= alertOverdue(plan, d, now);
      items.push({
        id: d.id,
        orderName: d.orderName,
        reason: d.reason,
        amountCents: d.amountCents,
        currencyCode: d.currencyCode,
        hoursLeft: hours,
        dueBy: dueByText(d.evidenceDueBy, shop.timezone),
        stage,
        recommendation: d.recommendation,
        prepared: d.snapshotAt !== null && d._count.drafts > 0,
      });
    }
    if (!items.length) continue;

    const { subject, text } = digest(shop.name ?? shop.domain, shop.domain, items, plan);
    const sent = await sendEmail({ to, subject, text, idempotencyKey: alertIdempotencyKey(shop.id, items, to) });
    const recordStages = () =>
      // All stages or none, so a crash here can't leave half the digest unrecorded.
      prisma.$transaction(
        items.map((item) => prisma.dispute.update({ where: { id: item.id }, data: { alertStage: item.stage } })),
      );
    if (!sent.sent) {
      result.failures++;
      console.warn(`[alerts] ${shop.domain}: ${sent.reason}`);
      if (sent.permanent) {
        // A rejected address won't start working by itself. Like the monthly
        // summary: record the stages and say so in the activity log once,
        // instead of retrying (and warning) every hour until the next stage.
        await recordStages();
        await logActivity(shop.id, "alerted", `Couldn't email a deadline alert to ${to}: ${emailFailureText(sent)}.`, {
          actor: "system",
          meta: { disputes: items.map((i) => i.id), reason: sent.reason },
        });
      } else if (overdue) {
        // Failing for hours (the provider down, our key revoked): retried every
        // hour, but the merchant should know not to count on the email. Once a day.
        const recent = await prisma.activity.count({
          where: {
            shopId: shop.id,
            kind: "alerted",
            message: { startsWith: ALERTS_FAILING_PREFIX },
            createdAt: { gt: new Date(now.getTime() - FAILING_NOTICE_EVERY_MS) },
          },
        });
        if (!recent) {
          await logActivity(
            shop.id,
            "alerted",
            `${ALERTS_FAILING_PREFIX}: ${emailFailureText(sent)}. StorePilot keeps trying every hour; until then, check your open disputes and their deadlines here.`,
            { actor: "system", meta: { disputes: items.map((i) => i.id), reason: sent.reason } },
          );
        }
      }
      continue;
    }
    result.emails++;
    result.disputes += items.length;
    await recordStages();
    await logActivity(shop.id, "alerted", `Emailed a deadline alert to ${to} about ${items.length} dispute${items.length === 1 ? "" : "s"}.`, {
      actor: "system",
      meta: { disputes: items.map((i) => i.id) },
    });
  }
  return result;
}
