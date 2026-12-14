// Who is looking at the demo. Every visitor gets their own demo store, keyed
// by a random id in an httpOnly cookie, so one visitor's settings, drafts,
// plan changes, submissions and resets never show up for the next one.
// Pure helpers (no database), shared by demo.server.ts and shop.server.ts.

import { DEMO_SHOP_DOMAIN } from "./fixtures";

export const DEMO_COOKIE = "sp_demo";

/** The public demo is on unless DEMO_MODE=off. */
export function demoEnabled(): boolean {
  return process.env.DEMO_MODE !== "off";
}

/** 128 bits as 32 lowercase hex characters. */
const ID_PATTERN = /^[0-9a-f]{32}$/;

/**
 * Search engine crawlers don't keep cookies, so each of their hits would seed
 * a new store. They share one store instead. Not a valid cookie value, so a
 * visitor can't opt into it.
 */
export const CRAWLER_DEMO_ID = "crawler";
/**
 * Crawlers, link previews, monitors and scripts: none keep cookies, so each
 * hit would otherwise seed a store and count as a demo visit. "bot" matches
 * Googlebot, bingbot, Slackbot and the like; the CUBOT phone brand is taken
 * out first so those phones get a store of their own. Headless browsers are
 * left alone: they keep cookies (the listing screenshot script is one).
 */
const CRAWLER_UA =
  /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|lighthouse|curl\/|wget\/|python-|go-http-client|whatsapp|googleother|inspectiontool|uptime|monitor|okhttp|axios\/|node-fetch|java\/|libwww|scrapy/i;
const PHONE_BRANDS = /\bcubot\b/gi;

/** Demo shops live under a domain Shopify never issues (real ones end in .myshopify.com). */
const DEMO_DOMAIN_SUFFIX = ".storepilot.local";
const DEMO_DOMAIN_PATTERN = /^demo-([0-9a-f]{32}|crawler)\.storepilot\.local$/;

/** How long the browser keeps the cookie. The store itself goes after a day idle. */
export const DEMO_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60;

export function newDemoId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isDemoId(value: unknown): value is string {
  return typeof value === "string" && (ID_PATTERN.test(value) || value === CRAWLER_DEMO_ID);
}

export function demoShopDomain(id: string): string {
  if (!isDemoId(id)) throw new Error("Invalid demo id");
  return `demo-${id}${DEMO_DOMAIN_SUFFIX}`;
}

export function demoIdFromDomain(domain: string): string | null {
  return DEMO_DOMAIN_PATTERN.exec(domain)?.[1] ?? null;
}

/** Domains only the demo may use: per-visitor stores and the old shared one. */
export function isReservedDemoDomain(domain: string): boolean {
  return domain === DEMO_SHOP_DOMAIN || domain.endsWith(DEMO_DOMAIN_SUFFIX);
}

/** The visitor's id from the Cookie header, if it is a well-formed one. */
export function demoIdFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== DEMO_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    if (ID_PATTERN.test(value)) return value;
  }
  return null;
}

export function isCrawler(userAgent: string | null): boolean {
  return Boolean(userAgent && CRAWLER_UA.test(userAgent.replace(PHONE_BRANDS, "")));
}

/** Secure when the visitor reached us over https (directly or through the proxy). */
export function demoCookieHeader(id: string, request: Request): string {
  const https =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
  return [
    `${DEMO_COOKIE}=${id}`,
    // Path=/, not /demo: client navigation fetches /demo.data, which /demo doesn't match.
    "Path=/",
    `Max-Age=${DEMO_COOKIE_MAX_AGE_S}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(https ? ["Secure"] : []),
  ].join("; ");
}
