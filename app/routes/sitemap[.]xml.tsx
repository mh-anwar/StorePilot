import type { LoaderFunctionArgs } from "react-router";
import { demoEnabled } from "../lib/demo/visitor";
import { NETWORK_CODES, networkCodeIndexable, REASON_CODES_UPDATED } from "../lib/disputes/network-codes";
import { GUIDES, guideDates, guidePath } from "../lib/guides";
import { PAGE_UPDATED, publicOrigin, sitemapFrom } from "../lib/seo";

// Public pages for search engines. The embedded app (/app) and the demo's
// write actions are left out on purpose. Each page's lastmod comes from
// PAGE_UPDATED (app/lib/seo.ts) or the guide's own dates; pages without a
// known date are listed without one. Reason-code pages nobody has checked
// yet (noindex) and the demo, when it is off, are left out.
export function sitemapXml(origin: string, opts: { demo?: boolean } = {}): string {
  const codePaths = NETWORK_CODES.filter(networkCodeIndexable).map((c) => `/reason-codes/${c.slug}`);
  const paths = [
    "/",
    ...(opts.demo === false ? [] : ["/demo"]),
    "/calculator",
    "/tools/response-letter",
    "/tools/should-i-fight",
    "/compare/percentage-fee-chargeback-services",
    "/guides",
    ...GUIDES.map((g) => guidePath(g)),
    "/reason-codes",
    ...codePaths,
    "/privacy",
  ];
  const guideUpdated = new Map(GUIDES.map((g) => [guidePath(g), guideDates(g).updated]));
  return sitemapFrom(
    origin,
    paths.map((path) => ({
      path,
      lastmod: PAGE_UPDATED[path] ?? guideUpdated.get(path) ?? (codePaths.includes(path) ? REASON_CODES_UPDATED : undefined),
    })),
  );
}

export const loader = ({ request }: LoaderFunctionArgs) => {
  return new Response(sitemapXml(publicOrigin(request), { demo: demoEnabled() }), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
};
