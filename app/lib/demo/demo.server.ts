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

import prisma from "../../db.server";
import type { StoreContext } from "../context.server";
import { buildPack, draftEvidence } from "../disputes/pack.server";
import { handleDisputeWebhook, syncDisputes } from "../disputes/sync.server";
import { refreshShopDetails } from "../shop.server";
import { incomingDemoDispute } from "./fixtures";
import { MockShopifyAdmin, webhookPayloadFor } from "./mock-admin";
import {
  CRAWLER_DEMO_ID,
  demoCookieHeader,
  demoIdFromCookie,
  demoIdFromDomain,
  demoShopDomain,
  isCrawler,
  newDemoId,
} from "./visitor";

export function demoEnabled(): boolean {
  return process.env.DEMO_MODE !== "off";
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
}

interface Registry {
  stores: Map<string, DemoStore>;
  /** The layout and page loaders ask for the same store at once; one check-reset-seed per id. */
  inflight: Map<string, Promise<StoreContext>>;
  /** Loaders of one request share one Request object, so a new visitor gets one id, not one per loader. */
  visitors: WeakMap<Request, Visitor>;
  created: number[];
  lastSweep: number;
}

interface Visitor {
  id: string;
  /** The request had no usable cookie; responses must set it. */
  isNew: boolean;
}

const g = globalThis as unknown as { __storepilotDemoStores?: Registry };

function registry(): Registry {
  g.__storepilotDemoStores ??= {
    stores: new Map(),
    inflight: new Map(),
    visitors: new WeakMap(),
    created: [],
    lastSweep: 0,
  };
  return g.__storepilotDemoStores;
}

function visitor(request: Request): Visitor {
  const r = registry();
  let v = r.visitors.get(request);
  if (!v) {
    const fromCookie = demoIdFromCookie(request.headers.get("Cookie"));
    if (fromCookie) v = { id: fromCookie, isNew: false };
    else if (isCrawler(request.headers.get("User-Agent"))) v = { id: CRAWLER_DEMO_ID, isNew: false };
    else v = { id: newDemoId(), isNew: true };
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
  const { id } = visitor(request);
  refuseCrawlerWrite(request, id);
  const r = registry();
  const pending = r.inflight.get(id);
  if (pending) return pending;
  const p = ensureStore(id).finally(() => {
    r.inflight.delete(id);
  });
  r.inflight.set(id, p);
  return p;
}

const ACTOR = "demo@storepilot.app";

async function ensureStore(id: string): Promise<StoreContext> {
  const now = Date.now();
  const r = registry();
  if (now - r.lastSweep >= demoLimits.sweepEveryMs) await sweepDemoStores(now, id);

  const domain = demoShopDomain(id);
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
  return createStore(id, now);
}

async function createStore(id: string, now: number): Promise<StoreContext> {
  const r = registry();
  r.created = r.created.filter((t) => now - t < 60_000);
  if (r.created.length >= demoLimits.newPerMinute) {
    throw new Response("The demo is busy. Try again in a minute.", { status: 503, headers: { "Retry-After": "60" } });
  }
  r.created.push(now);
  await recycleOldest(id);

  // Registered before the shop row exists, so a sweep running meanwhile keeps it.
  const store: DemoStore = { admin: new MockShopifyAdmin(), seq: 0, lastSeen: now };
  r.stores.set(id, store);
  try {
    return await seed(id, store);
  } catch (error) {
    await dropStore(id);
    throw error;
  }
}

async function seed(id: string, store: DemoStore): Promise<StoreContext> {
  const shop = await prisma.shop.create({
    data: { domain: demoShopDomain(id), isDemo: true, plan: "growth", minFightAmountCents: 4000 },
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
  await prisma.shop.deleteMany({ where: { domain: demoShopDomain(id), isDemo: true } });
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
    where: { isDemo: true, domain: { notIn: [...live].map(demoShopDomain) } },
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
  await prisma.shop.deleteMany({ where: { isDemo: true } });
}

/** Live demo stores in this process (for tests and monitoring). */
export function demoStoreCount(): number {
  return registry().stores.size;
}

function storeFor(ctx: StoreContext): DemoStore {
  const id = demoIdFromDomain(ctx.shop.domain);
  const store = id ? registry().stores.get(id) : undefined;
  if (!ctx.isDemo || !store) throw new Error("Not a live demo store");
  return store;
}

export function demoIsFull(ctx: StoreContext): boolean {
  return storeFor(ctx).seq >= MAX_SIMULATED_DISPUTES;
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
