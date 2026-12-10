// The shared screens link to `${base}/settings` and `${base}/billing`. Practice
// has no settings or plans of its own: those links open the real pages, and
// any other unknown practice path goes back to the practice inbox.
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

const REAL_PAGES: Record<string, string> = { settings: "/app/settings", billing: "/app/billing" };

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  // Shopify's redirect keeps the embedded-app parameters on a full page load.
  const { redirect } = await authenticate.admin(request);
  const first = (params["*"] ?? "").split("/")[0];
  throw redirect(Object.hasOwn(REAL_PAGES, first) ? REAL_PAGES[first] : "/app/practice");
};
