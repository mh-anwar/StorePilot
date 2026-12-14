// Keeps Shop.plan in step with the merchant's Shopify app subscription.
// Shopify is the source of truth; we mirror it on every app load (billing.check)
// and on app_subscriptions/update webhooks.

import type { Shop } from "@prisma/client";
import prisma from "../../db.server";
import { logActivity } from "../context.server";
import type { AdminClient } from "../shopify/admin-client";
import { ACTIVE_SUBSCRIPTIONS_QUERY } from "../shopify/queries";
import { formatShopDate } from "../shop-time";
import { isPlanKey, PLANS, planKeyFromName, TRIAL_DAYS, type PlanKey } from "./plans";

export interface SubscriptionLike {
  name: string;
  status?: string | null;
}

/** The best active plan among a shop's subscriptions. */
export function planFromSubscriptions(subs: SubscriptionLike[]): PlanKey {
  const active = subs.filter((s) => !s.status || s.status.toUpperCase() === "ACTIVE");
  const keys = active.map((s) => planKeyFromName(s.name));
  if (keys.includes("pro")) return "pro";
  if (keys.includes("growth")) return "growth";
  return "free";
}

export async function setPlan(shop: Shop, plan: PlanKey, actor = "system"): Promise<Shop> {
  if (shop.plan === plan) return shop;
  const updated = await prisma.shop.update({ where: { id: shop.id }, data: { plan } });
  await logActivity(shop.id, "plan_changed", `Plan changed from ${PLANS[shop.plan as PlanKey]?.label ?? shop.plan} to ${PLANS[plan].label}.`, {
    actor,
    // `to` is read back by firstPaidAt (trial already used).
    meta: { from: shop.plan, to: plan },
  });
  return updated;
}

/** app_subscriptions/update webhook body (REST shape). */
export interface AppSubscriptionWebhook {
  app_subscription?: { name?: string; status?: string; admin_graphql_api_id?: string };
}

const ENDED_STATUSES = ["CANCELLED", "DECLINED", "EXPIRED", "FROZEN"];

export async function handleSubscriptionWebhook(shopDomain: string, payload: AppSubscriptionWebhook) {
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  const sub = payload.app_subscription;
  if (!shop || !sub?.name) return null;
  const status = (sub.status ?? "").toUpperCase();
  const key = planKeyFromName(sub.name);
  if (status === "ACTIVE") return setPlan(shop, key);
  // Cancelled, declined, expired or frozen: only downgrade if it's the plan we think they're on.
  // PENDING/ACCEPTED (awaiting approval or activation) say nothing about the current plan.
  if (ENDED_STATUSES.includes(status) && shop.plan === key) return setPlan(shop, "free");
  return shop;
}

/**
 * Subscription webhooks can arrive late and out of order (an old plan's
 * CANCELLED after the new plan is ACTIVE), so when we can reach the Admin API
 * we ask Shopify what is active right now instead of trusting the event.
 */
export async function syncPlanFromShopify(shopDomain: string, admin: AdminClient) {
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  if (!shop) return null;
  const data = await admin.graphql<{
    currentAppInstallation: { activeSubscriptions: SubscriptionLike[] };
  }>(ACTIVE_SUBSCRIPTIONS_QUERY);
  return setPlan(shop, planFromSubscriptions(data.currentAppInstallation.activeSubscriptions));
}

// ---- Free trial: once per store ------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Trial days to give a new paid subscription. Shopify starts the configured
 * trial on every new subscription, so without this a merchant could switch
 * Growth -> Pro -> Growth (or reinstall) for a free week each time. The first
 * paid subscription gets the full trial; a later one only what's left of it,
 * counted from when the store first went on a paid plan.
 */
export function trialDaysLeft(firstPaid: Date | null, now = new Date(), trialDays = TRIAL_DAYS): number {
  if (!firstPaid) return trialDays;
  const used = (now.getTime() - firstPaid.getTime()) / DAY_MS;
  return Math.min(trialDays, Math.max(0, Math.floor(trialDays - used)));
}

// Statuses of a subscription that was approved and ran (EXPIRED and DECLINED
// are ones the merchant never approved, PENDING/ACCEPTED not running yet).
const RAN_STATUSES = new Set(["ACTIVE", "CANCELLED", "FROZEN"]);

export const ALL_SUBSCRIPTIONS_QUERY = `#graphql
  query StorePilotAllSubscriptions {
    currentAppInstallation {
      allSubscriptions(first: 50, sortKey: CREATED_AT) {
        nodes { name status createdAt }
      }
    }
  }
`;

/**
 * When this store first went on a paid plan, or null if it never has: the
 * earliest of Shopify's subscription history for this install and our own
 * plan_changed activity (which survives an uninstall and reinstall).
 */
export async function firstPaidAt(shop: Shop, admin: AdminClient | null): Promise<Date | null> {
  const dates: Date[] = [];
  const changes = await prisma.activity.findMany({
    where: { shopId: shop.id, kind: "plan_changed" },
    select: { message: true, meta: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  for (const a of changes) {
    let to: unknown = null;
    try {
      to = a.meta ? (JSON.parse(a.meta) as { to?: unknown }).to : null;
    } catch {
      to = null;
    }
    // Rows from before `meta` was written: "Plan changed from Free to Growth."
    const paid = to ? to === "growth" || to === "pro" : / to (Growth|Pro)\.$/.test(a.message);
    if (paid) {
      dates.push(a.createdAt);
      break;
    }
  }
  if (admin) {
    try {
      const data = await admin.graphql<{
        currentAppInstallation: { allSubscriptions: { nodes: Array<{ name: string; status: string; createdAt: string }> } };
      }>(ALL_SUBSCRIPTIONS_QUERY);
      for (const s of data.currentAppInstallation.allSubscriptions.nodes) {
        if (planKeyFromName(s.name) !== "free" && RAN_STATUSES.has(s.status.toUpperCase())) dates.push(new Date(s.createdAt));
      }
    } catch (error) {
      // Our own activity log still knows about every plan change we saw.
      console.warn(`[billing] couldn't read subscription history for ${shop.domain}`, error);
    }
  }
  const valid = dates.filter((d) => !Number.isNaN(d.getTime()));
  return valid.length ? new Date(Math.min(...valid.map((d) => d.getTime()))) : null;
}

/** An active subscription as billing.check returns it (only the fields we read). */
export interface CheckedSubscription extends SubscriptionLike {
  id: string;
  trialDays?: number | null;
  createdAt?: string | null;
}

export interface PlanNotice {
  tone: "success" | "warning";
  text: string;
}

/**
 * What to tell the merchant when Shopify sends them back from its approval
 * page (/app/billing?changed=<plan>): the plan is on, with the trial's end
 * date, or it wasn't approved and nothing changed.
 */
export function planChangeNotice(
  requested: string | null,
  current: PlanKey,
  subs: CheckedSubscription[],
  zone: string | null,
  now = new Date(),
): PlanNotice | null {
  if (!isPlanKey(requested) || requested === "free") return null;
  const label = PLANS[requested].label;
  if (current !== requested) {
    return {
      tone: "warning",
      text: `${label} wasn't approved, so you're still on ${PLANS[current].label} and your billing hasn't changed. Choose it again whenever you're ready.`,
    };
  }
  const sub = subs.find((s) => planKeyFromName(s.name) === requested);
  const start = sub?.createdAt ? new Date(sub.createdAt) : null;
  const trialEnd = start && sub?.trialDays ? new Date(start.getTime() + sub.trialDays * DAY_MS) : null;
  const trial =
    trialEnd && trialEnd > now ? ` Your free trial runs until ${formatShopDate(trialEnd, zone)}; Shopify bills you from then.` : "";
  return { tone: "success", text: `You're on ${label}.${trial}` };
}

export function billingTestMode(): boolean {
  return process.env.BILLING_TEST_MODE !== "false";
}
