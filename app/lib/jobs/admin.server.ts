// An Admin API client for a shop outside any request (jobs, reconciliation).
//
// The default reads the shop's offline session through the Shopify library's
// `unauthenticated.admin`, which also refreshes an expiring offline token.
// Tests (and anything without Partner credentials) swap in another provider.

import type { Shop } from "@prisma/client";
import { fromShopifyAdmin, type AdminClient } from "../shopify/admin-client";

/** Returns a client, or null when the shop can't be reached (app not configured, no offline session). Throws on transient errors. */
export type AdminProvider = (shop: Shop) => Promise<AdminClient | null>;

const offlineAdmin: AdminProvider = async (shop) => {
  // Imported lazily so the queue and its tests don't load the Shopify app config.
  const { shopifyConfigured, unauthenticated } = await import("../../shopify.server");
  if (!shopifyConfigured) return null;
  try {
    const { admin } = await unauthenticated.admin(shop.domain);
    return fromShopifyAdmin(admin);
  } catch (error) {
    // No offline session stored (never finished install, or it was deleted):
    // retrying won't help until the merchant opens the app again.
    if ((error as { name?: string }).name === "SessionNotFoundError") return null;
    throw error;
  }
};

let provider: AdminProvider = offlineAdmin;

export function adminForShop(shop: Shop): Promise<AdminClient | null> {
  return provider(shop);
}

/** For tests: pass a provider, or null to restore the real one. */
export function setAdminProvider(next: AdminProvider | null) {
  provider = next ?? offlineAdmin;
}
