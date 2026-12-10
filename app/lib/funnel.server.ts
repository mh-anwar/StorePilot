// Anonymous funnel counts for the public demo: did people open it, submit a
// response, and click through to install? One row per event, holding only the
// kind, the time, the demo shop's row id where there is one, and a few
// allow-listed words of context. No IPs, user agents, cookies or anything a
// visitor typed. Counting must never break the page, so failures are logged
// and swallowed.

import prisma from "../db.server";

export const FUNNEL_KINDS = ["demo_opened", "demo_submitted", "demo_install_clicked"] as const;
export type FunnelKind = (typeof FUNNEL_KINDS)[number];

/** Context worth keeping, as short fixed words (never free text from a request). */
export type FunnelMeta = Record<string, string | number | boolean>;

/** Rows older than this are deleted; the report only looks back 30 days. */
export const FUNNEL_RETENTION_DAYS = 180;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const g = globalThis as unknown as { __storepilotFunnelPrunedAt?: number };

export async function track(kind: FunnelKind, meta?: FunnelMeta, shopId?: string | null): Promise<void> {
  try {
    await prisma.funnelEvent.create({
      data: { kind, shopId: shopId ?? null, meta: meta && Object.keys(meta).length ? JSON.stringify(meta) : null },
    });
    const now = Date.now();
    if (now - (g.__storepilotFunnelPrunedAt ?? 0) >= PRUNE_EVERY_MS) {
      g.__storepilotFunnelPrunedAt = now;
      await prisma.funnelEvent.deleteMany({ where: { at: { lt: new Date(now - FUNNEL_RETENTION_DAYS * 86_400_000) } } });
    }
  } catch (error) {
    console.error(`[funnel] recording ${kind} failed`, error);
  }
}

export interface FunnelReport {
  /** First day included (UTC, YYYY-MM-DD). */
  since: string;
  days: number;
  /** Total per kind over the window. */
  totals: Record<FunnelKind, number>;
  /** kind -> day (UTC, YYYY-MM-DD) -> count. Days with no events are left out. */
  perDay: Record<FunnelKind, Record<string, number>>;
}

/** Counts per kind per UTC day for the last `days` days, today included. */
export async function funnelReport(now = new Date(), days = 30): Promise<FunnelReport> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  const rows = await prisma.funnelEvent.findMany({ where: { at: { gte: start } }, select: { kind: true, at: true } });
  const totals = Object.fromEntries(FUNNEL_KINDS.map((k) => [k, 0])) as Record<FunnelKind, number>;
  const perDay = Object.fromEntries(FUNNEL_KINDS.map((k) => [k, {}])) as Record<FunnelKind, Record<string, number>>;
  for (const row of rows) {
    const kind = row.kind as FunnelKind;
    if (!(FUNNEL_KINDS as readonly string[]).includes(kind)) continue;
    const day = row.at.toISOString().slice(0, 10);
    totals[kind] += 1;
    perDay[kind][day] = (perDay[kind][day] ?? 0) + 1;
  }
  return { since: start.toISOString().slice(0, 10), days, totals, perDay };
}
