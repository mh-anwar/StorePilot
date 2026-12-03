// Plans in the demo switch instantly; the embedded app goes through Shopify's
// approval page instead (see app.billing.tsx).
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useLoaderData } from "react-router";
import { PlansView } from "../components/PlansView";
import type { ActionResult } from "../lib/action-result";
import { setPlan } from "../lib/billing/billing.server";
import { isPlanKey, PLANS, type PlanKey } from "../lib/billing/plans";
import { packsUsed } from "../lib/disputes/records.server";
import { dashboardStats, plansRecord } from "../lib/disputes/views.server";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const ctx = await demoContext(request);
  return data({
    current: ctx.shop.plan as PlanKey,
    packsUsed: await packsUsed(ctx.shop.id),
    testMode: true,
    isDemo: true,
    record: plansRecord(await dashboardStats(ctx)),
  }, { headers: demoHeaders(request) });
};

export const action = async ({ request }: ActionFunctionArgs) =>
  data(await changePlan(request), { headers: demoHeaders(request) });

async function changePlan(request: Request): Promise<ActionResult> {
  const ctx = await demoContext(request);
  const plan = (await request.formData()).get("plan");
  // `in` would let "toString" or "constructor" through and store it as the plan.
  if (!isPlanKey(plan)) return { ok: false, error: "Unknown plan." };
  await setPlan(ctx.shop, plan, ctx.actor);
  return { ok: true, message: `Demo store switched to ${PLANS[plan].label}. In a real store Shopify asks the merchant to approve the charge first.` };
}

export default function DemoBilling() {
  return <PlansView data={useLoaderData<typeof loader>()} base="/demo" />;
}
