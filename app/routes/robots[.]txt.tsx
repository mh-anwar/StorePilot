import type { LoaderFunctionArgs } from "react-router";
import { publicOrigin } from "../lib/seo";

// Let search engines index the public pages, not the embedded app or auth.
// The demo's own pages (/demo/...) are a visitor's sample data; /demo itself stays open.
export function robotsTxt(origin: string): string {
  return [
    "User-agent: *",
    "Disallow: /app",
    "Disallow: /auth",
    "Disallow: /webhooks",
    "Disallow: /cron",
    "Disallow: /demo/",
    "Allow: /",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export const loader = ({ request }: LoaderFunctionArgs) =>
  new Response(robotsTxt(publicOrigin(request)), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
