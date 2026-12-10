import type { LoaderFunctionArgs } from "react-router";
import { NETWORK_CODES } from "../lib/disputes/network-codes";
import { GUIDES, guideDates, guidePath } from "../lib/guides";
import { PAGE_UPDATED, publicOrigin, sitemapFrom } from "../lib/seo";

// Public pages for search engines. The embedded app (/app) and the demo's
// write actions are left out on purpose. Each page's lastmod comes from
// PAGE_UPDATED (app/lib/seo.ts) or the guide's own dates; pages without a
// known date are listed without one.
export function sitemapXml(origin: string): string {
  const paths = [
    "/",
    "/demo",
    "/calculator",
    "/tools/response-letter",
    "/tools/should-i-fight",
    "/compare/percentage-fee-chargeback-services",
    "/guides",
    ...GUIDES.map((g) => guidePath(g)),
    "/reason-codes",
    ...NETWORK_CODES.map((c) => `/reason-codes/${c.slug}`),
    "/privacy",
  ];
  const guideUpdated = new Map(GUIDES.map((g) => [guidePath(g), guideDates(g).updated]));
  return sitemapFrom(
    origin,
    paths.map((path) => ({ path, lastmod: PAGE_UPDATED[path] ?? guideUpdated.get(path) })),
  );
}

export const loader = ({ request }: LoaderFunctionArgs) => {
  return new Response(sitemapXml(publicOrigin(request)), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
};
