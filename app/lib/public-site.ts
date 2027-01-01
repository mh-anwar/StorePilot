// What the public pages need to know about this server to point their
// calls to action somewhere that works: is the demo on,
// and is there an App Store listing to send installs to. The root loader
// reads it once (root.tsx); pages read it with usePublicSite()
// (routes/_index/site-nav.tsx). Safe to import from client code.

export interface PublicSite {
  /** DEMO_MODE isn't "off": /demo works. */
  demo: boolean;
  /** SHOPIFY_APP_STORE_URL, when it is an https URL. Install buttons go there once the app is listed. */
  appStoreUrl: string | null;
}

/** What a page rendered without the root loader (tests, an error page) assumes. */
export const DEFAULT_SITE: PublicSite = { demo: true, appStoreUrl: null };

/** Where an install button was pressed, as one fixed word for the funnel counts. */
export const INSTALL_SOURCES = [
  "landing",
  "nav",
  "guide",
  "reason_code",
  "tool",
  "calculator",
  "compare",
  "demo",
  "not_found",
] as const;
export type InstallSource = (typeof INSTALL_SOURCES)[number];

/** Only send merchants to a Shopify App Store listing. */
export function appStoreUrl(env: Record<string, string | undefined> = process.env): string | null {
  try {
    const url = new URL(env.SHOPIFY_APP_STORE_URL?.trim() ?? "");
    if (url.origin !== "https://apps.shopify.com" || url.username || url.password || url.pathname === "/") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Fall back to the instructions before the listing goes live. */
export function installHref(site: PublicSite, from: InstallSource): string {
  if (site.appStoreUrl) return site.appStoreUrl;
  return from === "landing" ? "/#install" : `/?from=${from}#install`;
}
