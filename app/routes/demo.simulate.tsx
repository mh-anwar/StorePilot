// Demo-only controls that play Shopify's part: a dispute arriving, the bank
// deciding, or starting over. Each acts on the visitor's own demo store.
// Also closes and reopens the guided tour (a cookie, no store change).
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { demoContext, demoHeaders, demoIsFull, resetDemo, simulateBankDecisions, simulateNewDispute } from "../lib/demo/demo.server";
import { tourCookieHeader } from "../lib/demo/tour";

/** Only demo pages, so the form can't be used to bounce visitors elsewhere. */
function backTo(value: FormDataEntryValue | null): string {
  const v = typeof value === "string" ? value : "";
  return /^\/demo(?:[/?#]|$)/.test(v) && !v.startsWith("//") ? v : "/demo";
}

function isHttps(request: Request): boolean {
  return (
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https"
  );
}

export const loader = () => redirect("/demo");

export const action = async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  const intent = String(form.get("intent"));
  const go = (to: string) => redirect(to, { headers: demoHeaders(request) });
  if (intent === "hide_tour" || intent === "show_tour") {
    const headers = demoHeaders(request);
    headers.append("Set-Cookie", tourCookieHeader(intent === "hide_tour", isHttps(request)));
    return redirect(backTo(form.get("back")), { headers });
  }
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
