// Mandatory privacy webhooks: customers/data_request, customers/redact, shop/redact.
// authenticate.webhook verifies the HMAC and answers 401 for forged requests.
// These arrive with no admin context (shop/redact always comes after uninstall),
// so nothing here calls Shopify.
import type { ActionFunctionArgs } from "react-router";
import { handleCompliance } from "../lib/gdpr.server";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId, triggeredAt } = await authenticate.webhook(request);
  await handleCompliance(String(topic), shop, payload, {
    // The webhook id is the same on every retry of a delivery; it dedupes them.
    webhookId: webhookId ?? request.headers.get("X-Shopify-Webhook-Id"),
    triggeredAt: triggeredAt ?? request.headers.get("X-Shopify-Triggered-At"),
  });
  return new Response();
};
