import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { RouteErrorPage } from "../components/AppErrorPage";
import { Inbox } from "../components/Inbox";
import { adminContext } from "../lib/app-context.server";
import { billingTestMode, planFromSubscriptions, setPlan } from "../lib/billing/billing.server";
import { PAID_PLANS } from "../lib/billing/plan-names";
import { inboxAction, inboxLoader } from "../lib/handlers.server";
import { shouldMirrorPlan } from "../lib/disputes/plan-mirror.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx, billing } = await adminContext(request);
  // Shopify is the source of truth for the plan; mirror it on the home page.
  // Not on every load: the inbox revalidates after each action and every few
  // seconds while preparing, and the app_subscriptions/update webhook and the
  // Plans page keep the plan current in between (see plan-mirror.server.ts).
  if (shouldMirrorPlan(ctx.shop.id, request)) {
    try {
      const { appSubscriptions } = await billing.check({ plans: [...PAID_PLANS], isTest: billingTestMode() });
      ctx.shop = await setPlan(ctx.shop, planFromSubscriptions(appSubscriptions));
    } catch (error) {
      console.warn("[billing] check failed", error);
    }
  }
  return inboxLoader(ctx, request);
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return inboxAction(ctx, request);
};

export default function Index() {
  return <Inbox data={useLoaderData<typeof loader>()} base="/app" />;
}

export function ErrorBoundary() {
  return <RouteErrorPage />;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
