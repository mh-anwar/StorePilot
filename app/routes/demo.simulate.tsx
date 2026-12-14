// Demo-only controls that play Shopify's part: a dispute arriving, the bank
// deciding, or starting over. Each acts on the visitor's own demo store.
// Also closes and reopens the guided tour (a cookie, no store change).
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { demoContext, demoHeaders, demoIsFull, resetDemo, simulateBankDecisions, simulateNewDispute } from "../lib/demo/demo.server";
import { withDemoNotice } from "../lib/demo/notices";
import { tourCookieHeader } from "../lib/demo/tour";

/**
 * Only demo pages, so the form can't be used to bounce visitors elsewhere.
 * Rebuilt through the URL parser, which drops newlines and percent-encodes
 * anything a Location header can't carry (a raw one used to throw a 500).
 */
export function backTo(value: FormDataEntryValue | null): string {
  const v = typeof value === "string" ? value.slice(0, 2000) : "";
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/demo";
  let url: URL;
  try {
    url = new URL(v, "http://demo.invalid");
  } catch {
    return "/demo";
  }
  if (url.origin !== "http://demo.invalid" || !/^\/demo(?:\/|$)/.test(url.pathname)) return "/demo";
  return url.pathname + url.search + url.hash;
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
  const back = backTo(form.get("back"));
  const go = (to: string) => redirect(to, { headers: demoHeaders(request) });
  if (intent === "hide_tour" || intent === "show_tour") {
    const headers = demoHeaders(request);
    headers.append("Set-Cookie", tourCookieHeader(intent === "hide_tour", isHttps(request)));
    return redirect(back, { headers });
  }
  if (intent === "reset") {
    await resetDemo(request);
    return go("/demo");
  }
  const ctx = await demoContext(request);
  if (intent === "new_dispute") {
    // The store holds as many as it can: say so rather than wiping the visitor's work.
    if (demoIsFull(ctx)) return go(withDemoNotice(back, "full"));
    const id = await simulateNewDispute(ctx);
    return go(`/demo/disputes/${id}`);
  }
  if (intent === "decide") {
    const decided = await simulateBankDecisions(ctx);
    if (!decided) return go(withDemoNotice(back, "nothing_submitted"));
    return go("/demo?tab=closed");
  }
  return go("/demo");
};
