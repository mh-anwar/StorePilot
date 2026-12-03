// Demo-only controls that play Shopify's part: a dispute arriving, the bank
// deciding, or starting over. Each acts on the visitor's own demo store.
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { demoContext, demoHeaders, demoIsFull, resetDemo, simulateBankDecisions, simulateNewDispute } from "../lib/demo/demo.server";

export const loader = () => redirect("/demo");

export const action = async ({ request }: ActionFunctionArgs) => {
  const intent = String((await request.formData()).get("intent"));
  const go = (to: string) => redirect(to, { headers: demoHeaders(request) });
  if (intent === "reset") {
    await resetDemo(request);
    return go("/demo");
  }
  let ctx = await demoContext(request);
  if (intent === "new_dispute") {
    if (demoIsFull(ctx)) {
      await resetDemo(request);
      ctx = await demoContext(request);
    }
    const id = await simulateNewDispute(ctx);
    return go(`/demo/disputes/${id}`);
  }
  if (intent === "decide") {
    await simulateBankDecisions(ctx);
    return go("/demo?tab=closed");
  }
  return go("/demo");
};
