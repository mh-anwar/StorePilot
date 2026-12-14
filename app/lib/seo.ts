// Shared bits for public pages' search and social previews: canonical URLs,
// page dates for the sitemap and Article data, and schema.org JSON-LD.
// Client-safe except publicOrigin, which reads the server's environment.

import { configuredAppUrl } from "./app-url";

export const SITE_NAME = "StorePilot";

/**
 * The public origin for canonical links, the sitemap, robots.txt and
 * structured data. The configured app URL whenever there is one, including
 * the URL Render and Fly provide when SHOPIFY_APP_URL isn't set (the documented
 * deploys): behind their proxies the request arrives as http:// with whatever
 * Host header the client sent, and neither belongs in a canonical URL.
 * Only a server with no configured URL (local development) falls back to the
 * request, taking https from the proxy when it says so.
 */
export function publicOrigin(request: Request): string {
  const configured = configuredAppUrl();
  if (configured) return configured;
  const url = new URL(request.url);
  const https = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
  return (https ? `https://${url.host}` : url.origin).replace(/\/$/, "");
}

/** Open Graph + Twitter image tags. Crawlers need an absolute image URL. */
export function socialImage(origin: string | undefined) {
  const image = ogImageUrl(origin);
  return [
    { property: "og:image", content: image },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:image", content: image },
  ];
}

export function ogImageUrl(origin: string | undefined): string {
  return `${origin ?? ""}/og.png`;
}

/** Absolute URL for a path, without a trailing slash except for the home page. */
export function canonicalUrl(origin: string, path: string): string {
  const clean = path === "/" ? "/" : `/${path.replace(/^\/+|\/+$/g, "")}`;
  return `${origin.replace(/\/$/, "")}${clean}`;
}

/**
 * When each public page's content last changed (YYYY-MM-DD). Bump the date when
 * you change a page's words. Guides carry their own dates in app/lib/guides.ts.
 * Used for the sitemap's lastmod and Article dateModified.
 */
export const PAGE_UPDATED: Record<string, string> = {
  "/": "2026-12-10",
  "/demo": "2026-12-03",
  "/calculator": "2026-12-10",
  "/tools/response-letter": "2026-12-10",
  "/tools/should-i-fight": "2026-12-10",
  "/compare/percentage-fee-chargeback-services": "2026-12-10",
  "/guides": "2026-12-10",
  "/reason-codes": "2026-12-10",
  "/privacy": "2026-12-14",
};

export interface PageMetaInput {
  title: string;
  description: string;
  /** Path of the page, e.g. "/guides/fraudulent". Query strings never go in the canonical URL. */
  path: string;
  origin: string | undefined;
  type?: "website" | "article";
}

/**
 * Title, description, canonical link, Open Graph and Twitter tags for a public page.
 * Without an origin (a meta call with no loader data) the canonical and og:url are left out
 * rather than written as relative URLs.
 */
export function pageMeta({ title, description, path, origin, type = "website" }: PageMetaInput) {
  const url = origin ? canonicalUrl(origin, path) : null;
  return [
    { title },
    { name: "description", content: description },
    ...(url ? [{ tagName: "link", rel: "canonical", href: url }, { property: "og:url", content: url }] : []),
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:type", content: type },
    { property: "og:site_name", content: SITE_NAME },
    ...socialImage(origin),
  ];
}

/** JSON for a <script type="application/ld+json">. "<" is escaped so the JSON can't close its script tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export const ORGANIZATION = { "@type": "Organization", name: SITE_NAME } as const;

export interface ArticleInput {
  title: string;
  description: string;
  url: string;
  origin: string;
  published: string;
  modified: string;
}

/** schema.org Article with the dates, author and image search engines look for. */
export function articleData(a: ArticleInput) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: a.title,
    description: a.description,
    url: a.url,
    mainEntityOfPage: { "@type": "WebPage", "@id": a.url },
    datePublished: a.published,
    dateModified: a.modified,
    author: { ...ORGANIZATION, url: canonicalUrl(a.origin, "/") },
    publisher: { ...ORGANIZATION, url: canonicalUrl(a.origin, "/") },
    image: ogImageUrl(a.origin),
  };
}

export interface Crumb {
  name: string;
  path: string;
}

/** schema.org BreadcrumbList. The home page is always the first crumb. */
export function breadcrumbData(origin: string, crumbs: Crumb[]) {
  const all = [{ name: SITE_NAME, path: "/" }, ...crumbs];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: all.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: canonicalUrl(origin, c.path),
    })),
  };
}

export interface FaqItem {
  q: string;
  a: string;
}

/** schema.org FAQPage from questions and plain-text answers. */
export function faqPageData(items: FaqItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map(({ q, a }) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
}

export interface DefinedTermInput {
  /** Anchor id of the term on the page. */
  id: string;
  term: string;
  definition: string;
}

/** schema.org DefinedTermSet for a glossary page; each term links to its anchor on the page. */
export function definedTermSetData(name: string, url: string, terms: DefinedTermInput[]) {
  return {
    "@context": "https://schema.org",
    "@type": "DefinedTermSet",
    name,
    url,
    hasDefinedTerm: terms.map((t) => ({
      "@type": "DefinedTerm",
      "@id": `${url}#${t.id}`,
      name: t.term,
      description: t.definition,
      url: `${url}#${t.id}`,
      inDefinedTermSet: url,
    })),
  };
}

export interface SitemapEntry {
  path: string;
  lastmod?: string;
}

/** A sitemap from a list of paths; lastmod is written only when the date is known. */
export function sitemapFrom(origin: string, entries: SitemapEntry[]): string {
  const urls = entries
    .map((e) => {
      const lastmod = e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : "";
      return `  <url><loc>${canonicalUrl(origin, e.path)}</loc>${lastmod}</url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
