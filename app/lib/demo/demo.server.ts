// The demo stores: real StoreContexts backed by seeded rows in the database
// and a MockShopifyAdmin instead of a Shopify store. Every code path (sync,
// packs, drafts, saving and submitting evidence, webhooks) is the production
// one; only the AdminClient differs.
//
// Each visitor gets their own store, keyed by the sp_demo cookie (visitor.ts),
// created on their first /demo request and seeded from fixtures. Stores idle
// for a day are deleted, and past MAX_STORES the least recently used one is
// recycled. Deletes only ever touch shops with isDemo set.
//
// The mock Admin API state lives in this process's memory, so this assumes a
// single app process per database (true today: one machine, SQLite). A demo
// shop row with no in-memory state is an orphan from a restart and is
// deleted and reseeded.
//
// Practice stores (/app/practice in the embedded app) are the same kind of
// store, keyed by the installed shop's domain instead of a cookie (the admin
// iframe drops third-party cookies). Their shop row lives at
// practice-<hash>.storepilot.local with isDemo set, so the real shop's stats,
// emails, CSV, pack allowance and jobs never see it, and the funnel doesn't
// count it. They are swept, recycled and reset like visitor stores.

import { createHash } from "node:crypto";
import { redirect } from "react-router";
import prisma from "../../db.server";
import { track } from "../funnel.server";
import type { StoreContext } from "../context.server";
import { buildPack, draftEvidence } from "../disputes/pack.server";
import { handleDisputeWebhook, syncDisputes } from "../disputes/sync.server";
import { refreshShopDetails } from "../shop.server";
import { incomingDemoDispute } from "./fixtures";
import { DEMO_LINK_SOURCES, HANDSHAKE_PARAM, INQUIRY, resolveDemoReason } from "./links";
import { MockShopifyAdmin, webhookPayloadFor } from "./mock-admin";
import type { TourFacts } from "./tour";
import {
  CRAWLER_DEMO_ID,
  demoCookieHeader,
  demoEnabled,
  demoIdFromCookie,
  demoIdFromDomain,
  demoShopDomain,
  isCrawler,
  newDemoId,
} from "./visitor";

export { demoEnabled };

const PRACTICE_PREFIX = "practice-";
const PRACTICE_DOMAIN_PATTERN = /^(practice-[0-9a-f]{32})\.storepilot\.local$/;

/** The registry key of a shop's practice store: a hash, so the domain itself isn't in the row. */
export function practiceKeyFor(shopDomain: string): string {
  const domain = shopDomain.trim().toLowerCase();
  if (!domain) throw new Error("Missing shop domain");
  return PRACTICE_PREFIX + createHash("sha256").update(domain).digest("hex").slice(0, 32);
}

function isPracticeKey(key: string): boolean {
  return key.startsWith(PRACTICE_PREFIX);
}

/** The shop row domain for a store key: a visitor id or a practice key. */
function domainFor(key: string): string {
  if (isPracticeKey(key)) {
    const domain = `${key}.storepilot.local`;
    if (!PRACTICE_DOMAIN_PATTERN.test(domain)) throw new Error("Invalid practice key");
    return domain;
  }
  return demoShopDomain(key);
}

/** The store key behind a demo shop domain, or null for any other domain. */
function keyFromDomain(domain: string): string | null {
  return demoIdFromDomain(domain) ?? PRACTICE_DOMAIN_PATTERN.exec(domain)?.[1] ?? null;
}

/** The practice store's shop domain for an installed shop (for tests and support). */
export function practiceShopDomain(shopDomain: string): string {
  return domainFor(practiceKeyFor(shopDomain));
}

/** Limits on the demo stores. Mutable so tests can shrink them. */
export const demoLimits = {
  /** Demo data older than this is thrown away so deadlines stay in the future. */
  maxAgeMs: 12 * 60 * 60 * 1000,
  /** A store nobody has opened for this long is deleted. */
  idleTtlMs: 24 * 60 * 60 * 1000,
  /** Live stores at most; a new visitor past this recycles the least recently used. */
  maxStores: 500,
  /** New stores per minute at most, so a cookieless script can't keep the database seeding. */
  newPerMinute: 120,
  /** How often an ordinary request also sweeps idle stores. */
  sweepEveryMs: 60 * 1000,
  /** "Install on my store" clicks counted per minute at most. Past it the click still redirects, uncounted. */
  installClicksPerMinute: 120,
  /**
   * Draft versions one demo store may hold (each edit or redraft adds one, up
   * to ~20 KB). Past it, drafting and saving are refused until Start over.
   */
  maxDrafts: 150,
};

/**
 * Each simulated dispute adds rows and mock Shopify state that stay until the
 * store is reset or expires. Past this many, the next simulation starts the
 * visitor's store over instead.
 */
export const MAX_SIMULATED_DISPUTES = 25;

interface DemoStore {
  admin: MockShopifyAdmin;
  seq: number;
  lastSeen: number;
  /** The demo shop's row id, once seeded (for the funnel counts). */
  shopId?: string;
  /** The dispute page the visitor opened last (the guided tour's links). */
  lastDisputeId?: string;
}

interface Registry {
  stores: Map<string, DemoStore>;
  /** The layout and page loaders ask for the same store at once; one check-reset-seed per id. */
  inflight: Map<string, Promise<StoreContext>>;
  /** One visitor per Request object. Each loader gets its own Request, hence the cookie redirect (HANDSHAKE_PARAM). */
  visitors: WeakMap<Request, Visitor>;
  created: number[];
  lastSweep: number;
  /** When each counted install click happened, for the per-minute cap. */
  installClicks: number[];
  /** When each counted install form submission happened, for the same cap. */
  installSubmits?: number[];
}

interface Visitor {
  id: string;
  /** The request had no usable cookie; responses must set it. */
  isNew: boolean;
  /** A browser's first page: send it its cookie with a redirect before making a store (see demoContext). */
  handshake?: boolean;
  /** Just back from that redirect with the cookie: this is the visit to count. */
  arrived?: boolean;
}

/**
 * A browser's first page is a redirect that hands it its cookie, marked with
 * ?sp_c=<seconds> (HANDSHAKE_PARAM). React Router gives each loader of a page
 * its own Request, so without it the layout and the page each made a new
 * visitor and seeded two stores for one first visit. Clients that never send
 * the cookie back never get a store of their own.
 */
const HANDSHAKE_WINDOW_S = 60;

/** Seconds since this request's handshake redirect, or null when it isn't one (or is too old to count). */
function handshakeAge(request: Request): number | null {
  const raw = new URL(request.url).searchParams.get(HANDSHAKE_PARAM);
  const sent = raw && /^\d{1,12}$/.test(raw) ? Number(raw) : NaN;
  const age = Math.floor(Date.now() / 1000) - sent;
  return Number.isFinite(age) && age >= 0 && age < HANDSHAKE_WINDOW_S ? age : null;
}

/** A browser asking for a page (not a script, a fetch or a test calling a loader directly). */
function isPageRequest(request: Request): boolean {
  return request.method === "GET" && (request.headers.get("Accept") ?? "").includes("text/html");
}

const g = globalThis as unknown as { __storepilotDemoStores?: Registry };

function registry(): Registry {
  g.__storepilotDemoStores ??= {
    stores: new Map(),
    inflight: new Map(),
    visitors: new WeakMap(),
    created: [],
    lastSweep: 0,
    installClicks: [],
  };
  return g.__storepilotDemoStores;
}

function visitor(request: Request): Visitor {
  const r = registry();
  let v = r.visitors.get(request);
  if (!v) {
    const fromCookie = demoIdFromCookie(request.headers.get("Cookie"));
    if (fromCookie) v = { id: fromCookie, isNew: false, arrived: handshakeAge(request) !== null };
    // HEAD requests are link checkers and uptime monitors: they read the shared store, never seed one.
    else if (isCrawler(request.headers.get("User-Agent")) || request.method === "HEAD") v = { id: CRAWLER_DEMO_ID, isNew: false };
    // Back from the cookie redirect without the cookie: cookies are off. Read-only, like a crawler.
    else if (isPageRequest(request) && handshakeAge(request) !== null) v = { id: CRAWLER_DEMO_ID, isNew: false };
    else v = { id: newDemoId(), isNew: true, handshake: isPageRequest(request) };
    r.visitors.set(request, v);
  }
  return v;
}

/** The visitor's demo id (for tests and logs). */
export function demoIdFor(request: Request): string {
  return visitor(request).id;
}

/**
 * Headers every demo response should carry: the Set-Cookie for a visitor's
 * first request. Pass to `data()` / `redirect()`.
 */
export function demoHeaders(request: Request): Headers {
  const headers = new Headers();
  const v = visitor(request);
  if (v.isNew) headers.append("Set-Cookie", demoCookieHeader(v.id, request));
  return headers;
}

/**
 * Whether a /demo/install request is a visitor's click worth counting. The
 * URL is public, so prefetchers, link scanners and scripts fetch it too, and
 * each hit used to add a FunnelEvent row: the count meant nothing and the
 * table grew with every request. Only someone who has been in the demo counts
 * (they carry its cookie). Anyone can send a well-formed cookie, so counted
 * clicks are also capped per minute.
 */
export function countsAsInstallClick(request: Request, now = Date.now()): boolean {
  if (request.method !== "GET") return false;
  if (isCrawler(request.headers.get("User-Agent"))) return false;
  const purpose = `${request.headers.get("Sec-Purpose") ?? ""} ${request.headers.get("Purpose") ?? ""}`;
  if (/prefetch|prerender|preview/i.test(purpose)) return false;
  if (!demoIdFromCookie(request.headers.get("Cookie"))) return false;
  const r = registry();
  r.installClicks = (r.installClicks ?? []).filter((t) => now - t < 60_000);
  if (r.installClicks.length >= demoLimits.installClicksPerMinute) return false;
  r.installClicks.push(now);
  return true;
}

/** The demo shop row behind the visitor's sp_demo cookie, if they have a live one (for the funnel counts). */
export async function demoShopIdFor(request: Request): Promise<string | null> {
  const id = demoIdFromCookie(request.headers.get("Cookie"));
  if (!id) return null;
  const shop = await prisma.shop.findUnique({ where: { domain: demoShopDomain(id) }, select: { id: true, isDemo: true } });
  return shop?.isDemo ? shop.id : null;
}

/**
 * Counts a valid install form submission from the landing page, with where
 * the visitor pressed Install and, for someone who has been in the demo, their
 * demo store (so demo visitors who go on to install can be told apart). Bots
 * are skipped and counts are capped per minute, like install clicks.
 */
export async function trackInstallSubmitted(request: Request, from: string, now = Date.now()): Promise<void> {
  if (isCrawler(request.headers.get("User-Agent"))) return;
  const r = registry();
  r.installSubmits = (r.installSubmits ?? []).filter((t) => now - t < 60_000);
  if (r.installSubmits.length >= demoLimits.installClicksPerMinute) return;
  r.installSubmits.push(now);
  await track("install_submitted", { from }, await demoShopIdFor(request).catch(() => null));
}

/**
 * The shared crawler store is what search engines and link previews show, and
 * anyone can claim it with a bot-like User-Agent. Crawlers only read, so it
 * takes no writes.
 */
function refuseCrawlerWrite(request: Request, id: string) {
  if (id === CRAWLER_DEMO_ID && request.method !== "GET" && request.method !== "HEAD") {
    throw new Response("The demo needs cookies to save changes.", { status: 403 });
  }
}

/** This visitor's demo store, created and seeded on first use. */
export function demoContext(request: Request): Promise<StoreContext> {
  if (!demoEnabled()) throw new Response("Demo is disabled on this server", { status: 404 });
  const v = visitor(request);
  if (v.handshake) {
    // Set the cookie and come back, so every loader of the next request agrees on the visitor.
    const url = new URL(request.url);
    url.searchParams.set(HANDSHAKE_PARAM, String(Math.floor(Date.now() / 1000)));
    throw redirect(url.pathname + url.search, { headers: { "Set-Cookie": demoCookieHeader(v.id, request), "Cache-Control": "no-store" } });
  }
  refuseCrawlerWrite(request, v.id);
  // A first visit (just back from the cookie redirect, or a client that called without one):
  // count it when their store is made.
  const firstVisit = v.isNew || v.arrived ? { from: arrivalSource(request) } : null;
  return storeOnce(v.id, firstVisit);
}

/** One check-reset-seed per key at a time; concurrent loaders share it. */
function storeOnce(key: string, firstVisit: FirstVisit = null): Promise<StoreContext> {
  const r = registry();
  const pending = r.inflight.get(key);
  if (pending) return pending;
  const p = ensureStore(key, firstVisit).finally(() => {
    r.inflight.delete(key);
  });
  r.inflight.set(key, p);
  return p;
}

/**
 * The practice store of an installed shop, created and seeded on first use.
 * Pass the domain from the authenticated admin session, never from the
 * request. Works with DEMO_MODE=off: it is behind the admin login, so the
 * reasons to turn off the public demo don't apply.
 */
export function practiceContext(shopDomain: string): Promise<StoreContext> {
  return storeOnce(practiceKeyFor(shopDomain));
}

/** Starts this shop's practice store over. The next request seeds a fresh one. */
export async function resetPractice(shopDomain: string) {
  const key = practiceKeyFor(shopDomain);
  const pending = registry().inflight.get(key);
  if (pending) await pending.catch(() => undefined);
  await dropStore(key);
}

const ACTOR = "demo@storepilot.app";

/** "guide", "tool" or "landing" when the visitor followed a marked demo link, else null. */
function arrivalSource(request: Request): string | null {
  const from = new URL(request.url).searchParams.get("from");
  return (DEMO_LINK_SOURCES as readonly string[]).includes(from ?? "") ? from : null;
}

type FirstVisit = { from: string | null } | null;

async function ensureStore(id: string, firstVisit: FirstVisit = null): Promise<StoreContext> {
  const now = Date.now();
  const r = registry();
  if (now - r.lastSweep >= demoLimits.sweepEveryMs) await sweepDemoStores(now, id);

  const domain = domainFor(id);
  let shop = await prisma.shop.findUnique({ where: { domain } });
  if (shop && !shop.isDemo) throw new Response("Demo unavailable", { status: 404 });
  let store = r.stores.get(id);
  const stale = shop && now - shop.installedAt.getTime() > demoLimits.maxAgeMs;
  if (!store || !shop || stale) {
    // No mock state (first visit, or the process restarted), no rows (swept
    // or recycled), or old data: start this visitor's store over.
    await dropStore(id);
    store = undefined;
    shop = null;
  }
  if (store && shop) {
    store.lastSeen = now;
    return { shop, admin: store.admin, actor: ACTOR, isDemo: true };
  }
  return createStore(id, now, firstVisit);
}

async function createStore(id: string, now: number, firstVisit: FirstVisit): Promise<StoreContext> {
  const r = registry();
  // Practice stores sit behind the admin login, one per installed shop, so the
  // limit against cookieless scripts doesn't apply (and must not 503 a merchant).
  const practice = isPracticeKey(id);
  if (!practice) {
    r.created = r.created.filter((t) => now - t < 60_000);
    if (r.created.length >= demoLimits.newPerMinute) {
      throw new Response("The demo is busy. Try again in a minute.", { status: 503, headers: { "Retry-After": "60" } });
    }
    r.created.push(now);
  }
  await recycleOldest(id);

  // Registered before the shop row exists, so a sweep running meanwhile keeps it.
  // The funnel counts public demo visitors only, never a merchant's practice.
  const store: DemoStore = {
    admin: new MockShopifyAdmin({ onSubmit: practice ? undefined : () => track("demo_submitted", undefined, store.shopId) }),
    seq: 0,
    lastSeen: now,
  };
  r.stores.set(id, store);
  try {
    const ctx = await seed(id, store);
    store.shopId = ctx.shop.id;
    if (firstVisit) await track("demo_opened", firstVisit.from ? { from: firstVisit.from } : undefined, ctx.shop.id);
    return ctx;
  } catch (error) {
    await dropStore(id);
    throw error;
  }
}

async function seed(id: string, store: DemoStore): Promise<StoreContext> {
  const shop = await prisma.shop.create({
    data: { domain: domainFor(id), isDemo: true, plan: "growth", minFightAmountCents: 4000 },
  });
  const ctx: StoreContext = { shop, admin: store.admin, actor: ACTOR, isDemo: true };
  ctx.shop = await refreshShopDetails(shop, store.admin);
  await syncDisputes(ctx);
  // Make the inbox look lived in: packs for the open disputes, drafts for two.
  const open = await prisma.dispute.findMany({
    where: { shopId: shop.id, status: "NEEDS_RESPONSE" },
    orderBy: { evidenceDueBy: "asc" },
  });
  for (const [i, d] of open.entries()) {
    await buildPack(ctx, d.id);
    if (i < 2) await draftEvidence(ctx, d.id);
  }
  return ctx;
}

/** Forgets the mock state and deletes the demo shop (rows cascade). Never touches a real shop. */
async function dropStore(id: string) {
  registry().stores.delete(id);
  await prisma.shop.deleteMany({ where: { domain: domainFor(id), isDemo: true } });
}

/** At the cap, the least recently used store (not one being set up right now) makes room. */
async function recycleOldest(keepId: string) {
  const r = registry();
  while (r.stores.size >= demoLimits.maxStores) {
    let oldest: [string, DemoStore] | null = null;
    for (const entry of r.stores) {
      if (entry[0] === keepId || r.inflight.has(entry[0])) continue;
      if (!oldest || entry[1].lastSeen < oldest[1].lastSeen) oldest = entry;
    }
    if (!oldest) return;
    await dropStore(oldest[0]);
  }
}

/**
 * Deletes demo stores idle past the TTL, and demo shop rows with no live
 * store (left by a restart, or the old shared demo store). Only rows with
 * isDemo set are deleted. Returns how many shops were deleted.
 */
export async function sweepDemoStores(now = Date.now(), keepId?: string): Promise<number> {
  const r = registry();
  r.lastSweep = now;
  for (const [id, store] of r.stores) {
    if (id === keepId || r.inflight.has(id)) continue;
    if (now - store.lastSeen > demoLimits.idleTtlMs) r.stores.delete(id);
  }
  const live = new Set([...r.stores.keys(), ...r.inflight.keys()]);
  if (keepId) live.add(keepId);
  const { count } = await prisma.shop.deleteMany({
    where: { isDemo: true, domain: { notIn: [...live].map(domainFor) } },
  });
  return count;
}

/** Starts this visitor's store over. The next request seeds a fresh one. */
export async function resetDemo(request: Request) {
  const { id } = visitor(request);
  refuseCrawlerWrite(request, id);
  const pending = registry().inflight.get(id);
  if (pending) await pending.catch(() => undefined);
  await dropStore(id);
}

/** Deletes every demo store (tests, or an operator starting the demo over). */
export async function resetAllDemoStores() {
  const r = registry();
  await Promise.allSettled([...r.inflight.values()]);
  r.stores.clear();
  r.created = [];
  r.lastSweep = 0;
  r.installClicks = [];
  r.installSubmits = [];
  await prisma.shop.deleteMany({ where: { isDemo: true } });
}

/** Live demo stores in this process (for tests and monitoring). */
export function demoStoreCount(): number {
  return registry().stores.size;
}

function storeFor(ctx: StoreContext): DemoStore {
  const key = keyFromDomain(ctx.shop.domain);
  const store = key ? registry().stores.get(key) : undefined;
  if (!ctx.isDemo || !store) throw new Error("Not a live demo store");
  return store;
}

export function demoIsFull(ctx: StoreContext): boolean {
  return storeFor(ctx).seq >= MAX_SIMULATED_DISPUTES;
}

/** Remembers the dispute page the visitor opened, for the guided tour. */
export function noteDemoDisputeViewed(ctx: StoreContext, disputeId: string) {
  if (!ctx.isDemo) return;
  const key = keyFromDomain(ctx.shop.domain);
  const store = key ? registry().stores.get(key) : undefined;
  if (store) store.lastDisputeId = disputeId;
}

export const DEMO_DRAFT_LIMIT_MESSAGE =
  "This demo store has saved as many draft versions as it can hold. Use Start over in the bar to keep trying things.";

/** Whether the demo store already holds demoLimits.maxDrafts draft versions. */
export async function demoDraftLimitReached(ctx: StoreContext): Promise<boolean> {
  if (!ctx.isDemo) return false;
  const count = await prisma.evidenceDraft.count({ where: { dispute: { shopId: ctx.shop.id } } });
  return count >= demoLimits.maxDrafts;
}

/** Runs the real disputes/create webhook handler with a new dispute. */
export async function simulateNewDispute(ctx: StoreContext) {
  const s = storeFor(ctx);
  s.seq += 1;
  const { dispute, order, extras } = incomingDemoDispute(new Date(), s.seq);
  s.admin.addDispute(dispute, order, extras);
  const result = await handleDisputeWebhook(ctx, webhookPayloadFor(dispute));
  return result.row.id;
}

/** Simulates the bank deciding every submitted dispute, then runs disputes/update. */
export async function simulateBankDecisions(ctx: StoreContext) {
  const s = storeFor(ctx);
  const submitted = await prisma.dispute.findMany({ where: { shopId: ctx.shop.id, status: "UNDER_REVIEW" } });
  for (const d of submitted) {
    // Strong packs win; the demo shouldn't pretend weak ones do.
    const outcome = (d.score ?? 0) >= 50 ? "WON" : "LOST";
    s.admin.setStatus(d.shopifyId, outcome);
    await handleDisputeWebhook(ctx, webhookPayloadFor(s.admin.getDispute(d.shopifyId)!));
  }
  return submitted.length;
}

/**
 * The visitor's dispute for a reason or guide slug (links.ts), preferring one
 * that still needs a response, soonest due first. Null when the demo has none.
 */
export async function demoDisputeForReason(ctx: StoreContext, reasonOrSlug: string | null): Promise<string | null> {
  const reason = resolveDemoReason(reasonOrSlug);
  if (!reason) return null;
  const where = { shopId: ctx.shop.id, ...(reason === INQUIRY ? { type: "INQUIRY" } : { reason }) };
  const row =
    (await prisma.dispute.findFirst({ where: { ...where, status: "NEEDS_RESPONSE" }, orderBy: { evidenceDueBy: "asc" }, select: { id: true } })) ??
    (await prisma.dispute.findFirst({ where, orderBy: { initiatedAt: "desc" }, select: { id: true } }));
  return row?.id ?? null;
}

/** What the guided tour (tour.ts) needs from the visitor's store. Reads only. */
export async function demoTourFacts(ctx: StoreContext, now = new Date()): Promise<TourFacts> {
  const shopId = ctx.shop.id;
  const open = { shopId, status: "NEEDS_RESPONSE", OR: [{ evidenceDueBy: null }, { evidenceDueBy: { gt: now } }] };
  const select = { id: true, orderName: true } as const;
  const [urgent, actions, submitted] = await Promise.all([
    prisma.dispute
      .findFirst({ where: { ...open, recommendation: "FIGHT" }, orderBy: { evidenceDueBy: "asc" }, select })
      .then((d) => d ?? prisma.dispute.findFirst({ where: open, orderBy: { evidenceDueBy: "asc" }, select })),
    prisma.activity.groupBy({
      by: ["kind"],
      where: { shopId, actor: ACTOR, kind: { in: ["decided", "edited", "saved", "submitted"] } },
    }),
    prisma.dispute.findMany({
      where: { shopId, drafts: { some: { submittedAt: { not: null } } } },
      select: { status: true },
    }),
  ]);
  const kinds = new Set(actions.map((a) => a.kind));
  const statuses = new Set(submitted.map((d) => d.status));
  const key = keyFromDomain(ctx.shop.domain);
  const lastDisputeId = (key ? registry().stores.get(key)?.lastDisputeId : undefined) ?? null;
  return {
    opened: lastDisputeId !== null,
    lastDisputeId,
    urgentDisputeId: urgent?.id ?? null,
    urgentLabel: urgent?.orderName ?? null,
    worked: kinds.size > 0,
    edited: kinds.has("edited") || kinds.has("saved"),
    submitted: submitted.length > 0,
    outcome: statuses.has("WON") ? "WON" : statuses.has("LOST") ? "LOST" : null,
  };
}
