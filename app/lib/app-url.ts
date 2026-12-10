// The app's public URL, from the environment. One place for it, so Shopify's
// OAuth (shopify.server.ts) and the public pages' canonical links, sitemap and
// structured data (seo.ts) can never disagree about where the app lives.
// No imports and no top-level env reads: safe to import from client-reachable
// modules, where the function is simply never called.

/**
 * SHOPIFY_APP_URL when set; otherwise the URL the host hands us: Render's
 * RENDER_EXTERNAL_URL, or https://<FLY_APP_NAME>.fly.dev on Fly. "" when none
 * is known (local development, tests). No trailing slash.
 */
export function configuredAppUrl(env: Record<string, string | undefined> = process.env): string {
  const url =
    env.SHOPIFY_APP_URL || env.RENDER_EXTERNAL_URL || (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : "");
  return url.trim().replace(/\/+$/, "");
}
