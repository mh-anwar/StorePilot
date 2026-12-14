// What the public pages need to know about this server to point their
// calls to action somewhere that works: is the demo on, are installs open,
// and is there an App Store listing to send installs to. The root loader
// reads it once (root.tsx); pages read it with usePublicSite()
// (routes/_index/site-nav.tsx). Safe to import from client code.

export interface PublicSite {
  /** DEMO_MODE isn't "off": /demo works. */
  demo: boolean;
  /** The Shopify app credentials are set, so the install form can start an install. */
  installsOpen: boolean;
  /** SHOPIFY_APP_STORE_URL, when it is an https URL. Install buttons go there once the app is listed. */
  appStoreUrl: string | null;
}

/** What a page rendered without the root loader (tests, an error page) assumes. */
export const DEFAULT_SITE: PublicSite = { demo: true, installsOpen: true, appStoreUrl: null };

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

export function installSource(value: unknown): InstallSource | null {
  return typeof value === "string" && (INSTALL_SOURCES as readonly string[]).includes(value) ? (value as InstallSource) : null;
}

/** SHOPIFY_APP_STORE_URL when it is an https URL, else null. */
export function appStoreUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.SHOPIFY_APP_STORE_URL?.trim();
  return url && /^https:\/\//i.test(url) ? url : null;
}

/**
 * Where an "Install" button goes: the App Store listing once there is one,
 * otherwise the landing page's install form, carrying the source so the form
 * submission can be counted by where it started.
 */
export function installHref(site: PublicSite, from: InstallSource): string {
  if (site.appStoreUrl) return site.appStoreUrl;
  return from === "landing" ? "/#install" : `/?from=${from}#install`;
}
