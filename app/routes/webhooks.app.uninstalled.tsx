// app/uninstalled: drop the access token straight away. Dispute data stays
// until Shopify sends shop/redact (48 hours later), so a quick reinstall
// doesn't lose the merchant's history. No admin context is expected here (the
// app is already uninstalled), and a repeat or late delivery is harmless.
import type { ActionFunctionArgs } from "react-router";
import { markUninstalled } from "../lib/shop.server";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, triggeredAt } = await authenticate.webhook(request);
  // A delivery raised before a reinstall is ignored (see markUninstalled).
  await markUninstalled(shop, triggeredAt ?? request.headers.get("X-Shopify-Triggered-At"));
  return new Response();
};
