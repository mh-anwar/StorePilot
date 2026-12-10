// "Install on my store" from the demo: counts the click (no personal data,
// lib/funnel.server.ts), then sends the visitor to the App Store listing when
// SHOPIFY_APP_STORE_URL is set, or to the install form on the landing page.
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { isCrawler } from "../lib/demo/visitor";
import { track } from "../lib/funnel.server";

/** Where the button sends people from (fixed words only). */
const PLACES = new Set(["bar", "tour"]);

function installTarget(): string {
  const url = process.env.SHOPIFY_APP_STORE_URL?.trim();
  if (url && /^https:\/\//i.test(url)) return url;
  return "/#install";
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (!isCrawler(request.headers.get("User-Agent"))) {
    const from = new URL(request.url).searchParams.get("from") ?? "";
    await track("demo_install_clicked", PLACES.has(from) ? { from } : undefined);
  }
  return redirect(installTarget(), { headers: { "Cache-Control": "no-store" } });
};
