// When the inbox loader asks Shopify Billing for the shop's plan. The check is
// a GraphQL round trip, and the inbox loader runs after every action on the
// page and every few seconds while "Prepare all" works, so it is done at most
// once per shop every few minutes. In between, the app_subscriptions/update
// webhook and the Plans page (which always checks) keep Shop.plan current.

const MIRROR_EVERY_MS = 5 * 60 * 1000;
const lastMirrored = new Map<string, number>();

/**
 * True when this inbox load should check billing. Always after Shopify's
 * approval page sends the merchant back (it adds charge_id to the URL), so a
 * new plan shows at once. Records the check as done.
 */
export function shouldMirrorPlan(shopId: string, request: Request, now = Date.now()): boolean {
  const back = new URL(request.url).searchParams.has("charge_id");
  const last = lastMirrored.get(shopId);
  if (!back && last !== undefined && now - last < MIRROR_EVERY_MS) return false;
  lastMirrored.set(shopId, now);
  // One entry per shop that opened the app; drop the oldest past a generous cap.
  if (lastMirrored.size > 10_000) lastMirrored.delete(lastMirrored.keys().next().value!);
  return true;
}
