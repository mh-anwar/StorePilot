// "Install on my store" from the demo: counts the click (no personal data,
// lib/funnel.server.ts), then sends the visitor to the App Store listing when
// SHOPIFY_APP_STORE_URL is set, or to the install form on the landing page
// (marked from=demo, so its submission is counted as coming from the demo).
// Everyone is redirected; only a demo visitor's click is counted, and at most
// so many a minute (countsAsInstallClick).
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { countsAsInstallClick, demoShopIdFor } from "../lib/demo/demo.server";
import { track } from "../lib/funnel.server";
import { appStoreUrl, installHref } from "../lib/public-site";
import { shopifyConfigured } from "../shopify.server";

/** Where the button sends people from (fixed words only). */
const PLACES = new Set(["bar", "tour"]);

function installTarget(): string {
  return installHref({ demo: true, installsOpen: shopifyConfigured, appStoreUrl: appStoreUrl() }, "demo");
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (countsAsInstallClick(request)) {
    const from = new URL(request.url).searchParams.get("from") ?? "";
    // The visitor's demo store, so a click can be told apart from a repeat by the same visitor.
    const shopId = await demoShopIdFor(request).catch(() => null);
    await track("demo_install_clicked", PLACES.has(from) ? { from } : undefined, shopId);
  }
  return redirect(installTarget(), { headers: { "Cache-Control": "no-store" } });
};
