// Welcome email: one per shop, soon after install.
//
// A store often installs StorePilot because of a chargeback, then forgets it.
// This email, sent once the first import has finished, says what StorePilot
// found (disputes needing a response and the nearest deadline, or none), the
// money already lost to disputes nobody answered, what emails the plan sends
// from now on, and the setup steps still missing.
//
// Sent by the hourly email run (scheduler.server.ts) under its lease, to shops
// installed in the last 7 days whose first sync finished. Shop.welcomeSentAt
// is set after Resend accepts it (or refuses the address for good), with a
// conditional update so an overlapping run can't send it twice; the send
// carries the idempotency key welcome/<shop id> in case a crash lands between
// the two. Demo and uninstalled shops are never emailed, nor shops with every
// email switch off or no address.

import prisma from "../../db.server";
import { hasAllReminders, planFor } from "../billing/plans";
import { logActivity, type StoreContext } from "../context.server";
import { deadlinePhrase, dueByText, hoursLeft } from "../disputes/deadline";
import { formatMoney } from "../disputes/evidence";
import { moneyWithOthers, type CurrencyAmount } from "../disputes/money";
import { dashboardStats } from "../disputes/views.server";
import type { Lease } from "../job-lock.server";
import { setupGuide } from "../onboarding";
import { adminAppUrl, GROWTH_ADDS, manageLine } from "./deadlines.server";
import { emailConfigured, emailFailureText, plural, sendEmail } from "./email.server";

/** How long after install a shop can still get its welcome email. */
export const WELCOME_WINDOW_DAYS = 7;

export function welcomeIdempotencyKey(shopId: string): string {
  return `welcome/${shopId}`;
}

export interface WelcomeFacts {
  /** Disputes that can still be answered: open, not sent, not accepted, deadline ahead. */
  open: number;
  nearest: { orderName: string | null; amountCents: number; currencyCode: string; hoursLeft: number; dueBy?: string | null } | null;
  /** Closed as lost with no response sent (dashboardStats' "lost without a response"). */
  unanswered: number;
  unansweredCents: number;
  unansweredOther: CurrencyAmount[];
  currencyCode: string;
  plan: string;
  alertsOn: boolean;
  /** Setup steps still to do, with absolute links into the app. */
  missingSteps: Array<{ title: string; href: string }>;
}

export function welcomeEmail(shopName: string, shopDomain: string, f: WelcomeFacts) {
  const plan = planFor(f.plan);
  const subject =
    f.open && f.nearest
      ? `StorePilot is set up: ${plural(f.open, "dispute")} ${f.open === 1 ? "needs" : "need"} a response, the first ${deadlinePhrase(f.nearest.hoursLeft)}`
      : "StorePilot is set up and watching for disputes";
  const lines = [`Hi ${shopName},`, "", "StorePilot has imported your Shopify Payments disputes.", ""];
  if (f.open && f.nearest) {
    const n = f.nearest;
    lines.push(
      `${plural(f.open, "dispute")} ${f.open === 1 ? "needs" : "need"} a response. The nearest deadline: ${n.orderName ?? "a dispute"} (${formatMoney(n.amountCents, n.currencyCode)}) is ${deadlinePhrase(n.hoursLeft)}${n.dueBy ? ` (by ${n.dueBy})` : ""}.`,
      "If no evidence reaches the bank by then, Shopify closes it as lost.",
    );
  } else {
    // Only promise the arrival email when deadline alerts are on (the line below says so when they're off).
    lines.push(f.alertsOn ? "No open disputes right now. We'll email you when one arrives." : "No open disputes right now.");
  }
  if (f.unanswered) {
    lines.push(
      "",
      `${plural(f.unanswered, "dispute")} on record (${moneyWithOthers(f.unansweredCents, f.currencyCode, f.unansweredOther)}) closed as lost without a response.`,
    );
  }
  lines.push("");
  if (!f.alertsOn) {
    lines.push("Deadline alerts are off, so StorePilot won't email you about new disputes. You can turn them on in settings.");
  } else if (hasAllReminders(plan)) {
    lines.push("From now on you'll get an email when a dispute arrives and again 7, 3 and 1 day before its deadline.");
  } else {
    lines.push("From now on you'll get an email when a dispute arrives and again on its last day.", GROWTH_ADDS);
  }
  if (f.missingSteps.length) {
    lines.push("", "Still to set up, so your responses have what banks look for:");
    for (const step of f.missingSteps) lines.push(`- ${step.title}: ${step.href}`);
  }
  lines.push("", `Open StorePilot: ${adminAppUrl(shopDomain)}`, "", manageLine(shopDomain));
  return { subject, text: lines.join("\n") };
}

async function welcomeFacts(ctx: StoreContext, now: Date): Promise<WelcomeFacts> {
  const shop = ctx.shop;
  // Same filter as the deadline alerts: what can still be answered.
  const open = await prisma.dispute.findMany({
    where: {
      shopId: shop.id,
      status: "NEEDS_RESPONSE",
      evidenceSentOn: null,
      redactedAt: null,
      evidenceDueBy: { gt: now },
      OR: [{ decision: null }, { decision: { not: "ACCEPT" } }],
    },
    orderBy: { evidenceDueBy: "asc" },
    select: { orderName: true, amountCents: true, currencyCode: true, evidenceDueBy: true },
  });
  const first = open[0];
  const stats = await dashboardStats(ctx);
  const guide = setupGuide(
    {
      lastSyncedAt: shop.lastSyncedAt?.toISOString() ?? null,
      supportEmail: shop.supportEmail,
      refundPolicy: shop.refundPolicy,
      shippingPolicy: shop.shippingPolicy,
      plan: shop.plan,
      setupDismissedAt: null,
    },
    adminAppUrl(shop.domain),
  );
  return {
    open: open.length,
    nearest: first
      ? {
          orderName: first.orderName,
          amountCents: first.amountCents,
          currencyCode: first.currencyCode,
          hoursLeft: hoursLeft(first.evidenceDueBy, now) ?? 0,
          dueBy: dueByText(first.evidenceDueBy, shop.timezone),
        }
      : null,
    unanswered: stats.unanswered,
    unansweredCents: stats.unansweredCents,
    unansweredOther: stats.other.unanswered,
    currencyCode: shop.currencyCode,
    plan: shop.plan,
    alertsOn: shop.deadlineAlerts,
    // The plan step is optional, and a sync link would post an intent; only steps with a page to open.
    missingSteps: guide.steps
      .filter((s) => !s.done && s.id !== "plan" && s.href)
      .map((s) => ({ title: s.title, href: s.href! })),
  };
}

export interface WelcomeRunResult {
  skipped?: string;
  emails: number;
  failures: number;
}

export async function runWelcomeEmails(now = new Date(), opts: { lease?: Lease } = {}): Promise<WelcomeRunResult> {
  const result: WelcomeRunResult = { emails: 0, failures: 0 };
  if (!emailConfigured()) return { ...result, skipped: "email not configured" };

  const shops = await prisma.shop.findMany({
    where: {
      uninstalledAt: null,
      isDemo: false,
      welcomeSentAt: null,
      lastSyncedAt: { not: null },
      installedAt: { gte: new Date(now.getTime() - WELCOME_WINDOW_DAYS * 86_400_000) },
      // A merchant who switched every email off gets none, this one included.
      OR: [{ deadlineAlerts: true }, { monthlySummary: true }],
    },
  });
  const markSent = (shopId: string) =>
    prisma.shop.updateMany({ where: { id: shopId, welcomeSentAt: null }, data: { welcomeSentAt: now } });
  for (const shop of shops) {
    if (opts.lease && !(await opts.lease.extend({ ifOlderThanMs: 60_000 }))) {
      result.skipped = "lease lost";
      break;
    }
    // No address: try again next hour, in case the merchant adds one in settings.
    const to = (shop.alertEmail ?? shop.email ?? "").trim();
    if (!to) continue;
    const ctx = { shop, admin: null as never, actor: "system", isDemo: false } satisfies StoreContext;
    const { subject, text } = welcomeEmail(shop.name ?? shop.domain, shop.domain, await welcomeFacts(ctx, now));
    const sent = await sendEmail({ to, subject, text, idempotencyKey: welcomeIdempotencyKey(shop.id) });
    if (!sent.sent) {
      result.failures++;
      console.warn(`[welcome] ${shop.domain}: ${sent.reason}`);
      if (sent.permanent) {
        // A rejected address won't start working; it's one welcome, not worth retrying.
        await markSent(shop.id);
        await logActivity(shop.id, "alerted", `Couldn't email the welcome message to ${to}: ${emailFailureText(sent)}.`, {
          actor: "system",
          meta: { reason: sent.reason },
        });
      }
      continue;
    }
    result.emails++;
    await markSent(shop.id);
    await logActivity(shop.id, "alerted", `Emailed the welcome message to ${to}.`, { actor: "system" });
  }
  return result;
}
