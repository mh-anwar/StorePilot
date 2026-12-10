// Practice-mode controls that play Shopify's and the bank's part: a sample
// chargeback arriving, the bank deciding, or starting the practice store over.
// Each acts on the signed-in shop's practice store only.
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { adminContext } from "../lib/app-context.server";
import {
  demoIsFull,
  practiceContext,
  resetPractice,
  simulateBankDecisions,
  simulateNewDispute,
} from "../lib/demo/demo.server";

export const loader = () => redirect("/app/practice");

export const action = async ({ request }: ActionFunctionArgs) => {
  const { ctx: real } = await adminContext(request);
  const domain = real.shop.domain;
  const intent = String((await request.formData()).get("intent") ?? "");
  if (intent === "reset") {
    await resetPractice(domain);
    return redirect("/app/practice");
  }
  let ctx = await practiceContext(domain);
  if (intent === "new_dispute") {
    if (demoIsFull(ctx)) {
      await resetPractice(domain);
      ctx = await practiceContext(domain);
    }
    const id = await simulateNewDispute(ctx);
    return redirect(`/app/practice/disputes/${id}`);
  }
  if (intent === "decide") {
    await simulateBankDecisions(ctx);
    return redirect("/app/practice?tab=closed");
  }
  return redirect("/app/practice");
};
