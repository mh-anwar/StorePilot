// Turns whatever a merchant pastes into the install box into their store's
// myshopify.com domain. Pure and client-safe: the landing page shows the
// result as they type, and the server checks it again before login.
//
// Accepts: "my-store", "my-store.myshopify.com", "https://my-store.myshopify.com/admin",
// "admin.shopify.com/store/my-store" (the URL of the new Shopify admin), with
// any case, spaces, protocol, path, query or trailing slash.

export type ShopDomainResult = { ok: true; shop: string } | { ok: false; error: string };

// Shopify store handles: lowercase letters, digits and hyphens, starting with a letter or digit.
const HANDLE = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function normalizeShopDomain(raw: unknown): ShopDomainResult {
  const text = (typeof raw === "string" ? raw : "").trim().toLowerCase();
  if (!text) return { ok: false, error: "Enter your store's Shopify address." };

  const withoutProtocol = text.replace(/^[a-z]+:\/\//, "").replace(/^\/+/, "");
  const [hostPart, ...pathParts] = withoutProtocol.split(/[/?#]/);
  const host = hostPart.replace(/:\d+$/, "").replace(/\.$/, "");

  let handle: string | null = null;
  if (host === "admin.shopify.com") {
    // admin.shopify.com/store/<handle>/...
    const parts = pathParts.filter(Boolean);
    handle = parts[0] === "store" && parts[1] ? parts[1] : null;
    if (!handle) {
      return { ok: false, error: "That admin link has no store in it. It should look like admin.shopify.com/store/my-store." };
    }
  } else if (host.endsWith(".myshopify.com")) {
    handle = host.slice(0, -".myshopify.com".length);
  } else if (!host.includes(".")) {
    handle = host;
  } else {
    return {
      ok: false,
      error: "That looks like your store's own domain. Use the myshopify.com address instead (see where to find it below).",
    };
  }

  if (!HANDLE.test(handle)) {
    return { ok: false, error: "Store addresses only use letters, numbers and hyphens, like my-store.myshopify.com." };
  }
  return { ok: true, shop: `${handle}.myshopify.com` };
}
