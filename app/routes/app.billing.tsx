import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { PlansView } from "../components/PlansView";
import { adminContext } from "../lib/app-context.server";
import { adminAppUrl } from "../lib/alerts/deadlines.server";
import {
  billingTestMode,
  firstPaidAt,
  planChangeNotice,
  planFromSubscriptions,
  setPlan,
  trialDaysLeft,
  type CheckedSubscription,
} from "../lib/billing/billing.server";
import { PAID_PLANS, PLAN_GROWTH, PLAN_PRO } from "../lib/billing/plan-names";
import { PLANS, type PlanKey } from "../lib/billing/plans";
import { packsUsed } from "../lib/disputes/records.server";
import { dashboardStats, plansRecord } from "../lib/disputes/views.server";
import type { ActionResult } from "../lib/action-result";

/** Redirects (Shopify's approval page, re-auth) are thrown as Responses and must go through. */
function rethrowResponse(error: unknown) {
  if (error instanceof Response) throw error;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx, billing } = await adminContext(request);
  let subs: CheckedSubscription[] = [];
  let billingUnavailable = false;
  try {
    ({ appSubscriptions: subs } = await billing.check({ plans: [...PAID_PLANS], isTest: billingTestMode() }));
    ctx.shop = await setPlan(ctx.shop, planFromSubscriptions(subs), ctx.actor);
  } catch (error) {
    rethrowResponse(error);
    // Same as the home page: a Shopify hiccup shouldn't take the Plans page down. Show the last known plan.
    console.error(`[billing] billing.check failed for ${ctx.shop.domain}`, error);
    billingUnavailable = true;
  }
  const shop = ctx.shop;
  const current = shop.plan as PlanKey;
  const changed = new URL(request.url).searchParams.get("changed");
  return {
    current,
    packsUsed: await packsUsed(shop.id),
    testMode: billingTestMode(),
    isDemo: false,
    record: plansRecord(await dashboardStats(ctx)),
    trialDays: trialDaysLeft(await firstPaidAt(shop, ctx.admin)),
    billingUnavailable,
    notice: billingUnavailable ? null : planChangeNotice(changed, current, subs, shop.timezone),
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { ctx, billing } = await adminContext(request);
  const form = await request.formData();
  const plan = String(form.get("plan") ?? "");
  const isTest = billingTestMode();
  const currentLabel = PLANS[ctx.shop.plan as PlanKey]?.label ?? "your current plan";

  if (plan === "free") {
    let subs: CheckedSubscription[];
    try {
      ({ appSubscriptions: subs } = await billing.check({ plans: [...PAID_PLANS], isTest }));
    } catch (error) {
      rethrowResponse(error);
      console.error(`[billing] billing.check failed for ${ctx.shop.domain}`, error);
      return {
        ok: false,
        error: `We couldn't reach Shopify billing, so nothing changed: you're still on ${currentLabel}. Try again in a moment.`,
      };
    }
    let cancelled = 0;
    for (const sub of subs) {
      try {
        await billing.cancel({ subscriptionId: sub.id, isTest, prorate: true });
        cancelled++;
      } catch (error) {
        rethrowResponse(error);
        console.error(`[billing] cancel failed for ${ctx.shop.domain} (${sub.id})`, error);
        // Mirror what is still active, so the app doesn't claim a plan that was cancelled.
        await setPlan(ctx.shop, planFromSubscriptions(subs.slice(cancelled)), ctx.actor);
        return {
          ok: false,
          error:
            cancelled === 0
              ? `Shopify didn't cancel your subscription, so you're still on ${currentLabel} and billed as before. Try again in a moment.`
              : "Shopify cancelled part of your subscription and then stopped. Check Settings > Apps in your Shopify admin to see what's still billed, and try again.",
        };
      }
    }
    await setPlan(ctx.shop, "free", ctx.actor);
    return { ok: true, message: "You're on the Free plan. Your paid subscription was cancelled." };
  }
  if (plan === "growth" || plan === "pro") {
    // The trial is once per store: a later subscription gets only what's left of it.
    const trialDays = trialDaysLeft(await firstPaidAt(ctx.shop, ctx.admin));
    // Shopify sends the merchant back to Plans, which says whether the change went through.
    const returnUrl = process.env.SHOPIFY_API_KEY ? adminAppUrl(ctx.shop.domain, `/billing?changed=${plan}`) : undefined;
    try {
      // Throws a redirect to Shopify's approval page.
      await billing.request({ plan: plan === "pro" ? PLAN_PRO : PLAN_GROWTH, isTest, trialDays, returnUrl });
    } catch (error) {
      rethrowResponse(error);
      console.error(`[billing] billing.request failed for ${ctx.shop.domain}`, error);
      return {
        ok: false,
        error: `Shopify couldn't start the change to ${PLANS[plan].label}, so nothing changed: you're still on ${currentLabel}. Try again in a moment.`,
      };
    }
  }
  return { ok: false, error: "Unknown plan." };
};

export default function Billing() {
  return <PlansView data={useLoaderData<typeof loader>()} base="/app" />;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
