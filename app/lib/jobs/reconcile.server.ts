// Hourly reconciliation. Outcomes (won, lost) only reach us by webhook, and a
// missed webhook would leave stats, "money recovered" and the review prompt
// wrong for good. Once an hour, re-read every dispute we still think is open
// or under review, for every installed (non-demo) shop, and apply any change
// through recordDispute, the same path a webhook takes.
//
// Runs as a "reconcile" job queued by the worker each hour (deduped per hour
// across instances), and holds the "reconcile" JobLock so two runs never
// overlap.

import type { Shop } from "@prisma/client";
import prisma from "../../db.server";
import type { StoreContext } from "../context.server";
import { recordDispute } from "../disputes/sync.server";
import { DEFAULT_LEASE_MS, withJobLock } from "../job-lock.server";
import { fillShopZone } from "../shop.server";
import type { AdminClient } from "../shopify/admin-client";
import { fetchDispute } from "../shopify/api.server";
import { adminForShop, type AdminProvider } from "./admin.server";
import { enqueueJob } from "./queue.server";
import type { JobRun } from "./types";

export const RECONCILE = "reconcile";
export const RECONCILE_LOCK = "reconcile";
const OPEN_STATUSES = ["NEEDS_RESPONSE", "UNDER_REVIEW"];

export interface ReconcileResult {
  skipped?: "locked" | "lease lost";
  shops: number;
  checked: number;
  changed: number;
  failures: number;
}

/** Re-reads one shop's open disputes. Returns how many it checked and how many changed. */
export async function reconcileShop(ctx: StoreContext, keepAlive: () => Promise<boolean> = async () => true) {
  const rows = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id, status: { in: OPEN_STATUSES } },
    select: { shopifyId: true },
    orderBy: { initiatedAt: "asc" },
  });
  let checked = 0;
  let changed = 0;
  let lost = false;
  for (const { shopifyId } of rows) {
    if (!(await keepAlive())) {
      lost = true;
      break;
    }
    const remote = await fetchDispute(ctx.admin, shopifyId);
    checked++;
    if (!remote) continue; // Shopify no longer returns it; leave our copy alone
    const result = await recordDispute(ctx, remote);
    if (result.statusChanged) changed++;
  }
  return { checked, changed, lost };
}

/** Shops installed before we read shop.ianaTimezone get it here. Never fails the run. */
async function fillZone(shop: Shop, admin: AdminClient): Promise<string | null> {
  try {
    return await fillShopZone(shop, admin);
  } catch (error) {
    console.warn(`[reconcile] ${shop.domain}: could not read the shop's time zone`, error);
    return null;
  }
}

/** Every installed, non-demo shop. A shop that fails is logged and skipped. */
export async function reconcileAll(
  opts: { keepAlive?: () => Promise<boolean>; adminFor?: AdminProvider } = {},
): Promise<ReconcileResult> {
  const keepAlive = opts.keepAlive ?? (async () => true);
  const adminFor = opts.adminFor ?? adminForShop;
  const shops: Shop[] = await prisma.shop.findMany({
    where: { uninstalledAt: null, isDemo: false },
    orderBy: { installedAt: "asc" },
  });
  const out: ReconcileResult = { shops: 0, checked: 0, changed: 0, failures: 0 };
  for (const shop of shops) {
    try {
      const open = await prisma.dispute.count({ where: { shopId: shop.id, status: { in: OPEN_STATUSES } } });
      if (open === 0 && shop.timezone) continue;
      const admin = await adminFor(shop);
      if (!admin) continue;
      if (!shop.timezone) shop.timezone = await fillZone(shop, admin);
      if (open === 0) continue;
      out.shops++;
      const r = await reconcileShop({ shop, admin, actor: "system", isDemo: false }, keepAlive);
      out.checked += r.checked;
      out.changed += r.changed;
      if (r.lost) return { ...out, skipped: "lease lost" };
    } catch (error) {
      out.failures++;
      console.warn(`[reconcile] ${shop.domain} failed`, error);
    }
  }
  return out;
}

/** The job handler: one run at a time across processes. */
export async function runReconcile(run: JobRun, opts: { adminFor?: AdminProvider } = {}): Promise<ReconcileResult> {
  const r = await withJobLock(
    RECONCILE_LOCK,
    (lease) =>
      reconcileAll({
        adminFor: opts.adminFor,
        keepAlive: async () => (await lease.extend({ ifOlderThanMs: 60_000 })) && (await run.heartbeat()),
      }),
    { ttlMs: DEFAULT_LEASE_MS },
  );
  const result = r.ran ? r.value : { skipped: "locked" as const, shops: 0, checked: 0, changed: 0, failures: 0 };
  if (result.changed || result.failures || result.skipped) console.log("[reconcile]", JSON.stringify(result));
  return result;
}

/** Queues this hour's run. Several instances calling this queue one job. */
export function queueHourlyReconcile(now = new Date()) {
  const hour = now.toISOString().slice(0, 13); // YYYY-MM-DDTHH
  return enqueueJob({ kind: RECONCILE, dedupeKey: `${RECONCILE}:${hour}`, maxAttempts: 2 });
}
