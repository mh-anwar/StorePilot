// Anonymous funnel counts for the public demo: did people open it, submit a
// response and click through to install? install_submitted only has old rows,
// from a form the landing page no longer has. One row per event, holding only the
// kind, the time, the demo shop's row id where there is one, and a few
// allow-listed words of context. No IPs, user agents, cookies or anything a
// visitor typed. Counting must never break the page, so failures are logged
// and swallowed.

import prisma from "../db.server";
import { setupGuide } from "./onboarding";

export const FUNNEL_KINDS = ["demo_opened", "demo_submitted", "demo_install_clicked", "install_submitted"] as const;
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
  /** Events per kind over the window (a visitor who submits five times adds five). */
  totals: Record<FunnelKind, number>;
  /**
   * Distinct demo visitors per kind (by demo store); events with no store
   * each count once. Compare these, not totals, for conversion rates.
   */
  visitors: Record<FunnelKind, number>;
  /** kind -> where it came from (meta.from: bar, tour, guide, tool, landing, …; "direct" when unmarked) -> events. */
  bySource: Record<FunnelKind, Record<string, number>>;
  /** kind -> day (UTC, YYYY-MM-DD) -> count. Days with no events are left out. */
  perDay: Record<FunnelKind, Record<string, number>>;
}

function sourceOf(meta: string | null): string {
  if (!meta) return "direct";
  try {
    const from = (JSON.parse(meta) as { from?: unknown }).from;
    return typeof from === "string" && /^[a-z_]{1,20}$/.test(from) ? from : "direct";
  } catch {
    return "direct";
  }
}

/** Counts per kind per UTC day for the last `days` days, today included. */
export async function funnelReport(now = new Date(), days = 30): Promise<FunnelReport> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  const rows = await prisma.funnelEvent.findMany({
    where: { at: { gte: start } },
    select: { kind: true, at: true, shopId: true, meta: true },
  });
  const byKind = <T>(make: () => T) => Object.fromEntries(FUNNEL_KINDS.map((k) => [k, make()])) as Record<FunnelKind, T>;
  const totals = byKind(() => 0);
  const perDay = byKind<Record<string, number>>(() => ({}));
  const bySource = byKind<Record<string, number>>(() => ({}));
  const seen = byKind(() => new Set<string>());
  const anonymous = byKind(() => 0);
  for (const row of rows) {
    const kind = row.kind as FunnelKind;
    if (!(FUNNEL_KINDS as readonly string[]).includes(kind)) continue;
    const day = row.at.toISOString().slice(0, 10);
    totals[kind] += 1;
    perDay[kind][day] = (perDay[kind][day] ?? 0) + 1;
    const source = sourceOf(row.meta);
    bySource[kind][source] = (bySource[kind][source] ?? 0) + 1;
    if (row.shopId) seen[kind].add(row.shopId);
    else anonymous[kind] += 1;
  }
  const visitors = byKind(() => 0);
  for (const k of FUNNEL_KINDS) visitors[k] = seen[k].size + anonymous[k];
  return { since: start.toISOString().slice(0, 10), days, totals, visitors, bySource, perDay };
}

// ---- App activation funnel (real installs) ---------------------------------
//
// Computed on request from the tables the app already keeps; nothing extra is
// recorded. Demo shops are left out everywhere. shop/redact deletes a shop and
// everything it owns 48 hours after uninstall, so stores that uninstalled and
// were redacted drop out of these numbers entirely: early cohorts and the
// uninstall count are understated, and money recovered only covers stores
// still on record.

export const APP_FUNNEL_WEEKS = 12;
/** "Within N days of install" for the activation steps. */
export const ACTIVATION_DAYS = 30;
/** "Uninstalled within N days" counts as early churn. */
export const EARLY_UNINSTALL_DAYS = 7;
const DAY_MS = 86_400_000;

export const APP_FUNNEL_NOTE =
  "Computed from live tables. shop/redact deletes a store and its disputes 48 hours after uninstall, " +
  "so redacted stores are missing: uninstalls and early cohorts are understated and recovered money only covers stores still on record. " +
  "synced and setupComplete are current state (no timestamp is kept), not 'within 30 days'. " +
  "A reinstall moves a store to the week it reinstalled.";

export interface AppCohort {
  /** Monday of the install week (UTC, YYYY-MM-DD). */
  week: string;
  installed: number;
  /** Has imported disputes at least once (Shop.lastSyncedAt). */
  synced: number;
  /** Support email and both policies filled in (the setup guide's contact and policies steps). */
  setupComplete: number;
  /** Built an evidence pack within 30 days of install. */
  packBuilt: number;
  /** Submitted a response within 30 days of install. */
  submitted: number;
  /** Installed and on Growth or Pro right now. */
  paidNow: number;
  /** Uninstalled within 7 days of install. */
  uninstalled7d: number;
  /** Was shown the App Store review prompt. */
  reviewAsked: number;
}

export interface AppFunnelReport {
  /** First cohort week (UTC Monday, YYYY-MM-DD). */
  since: string;
  weeks: number;
  /** Oldest week first; every week is present, empty ones as zeros. */
  cohorts: AppCohort[];
  totals: {
    /** Non-demo stores on record, any install date. */
    shops: number;
    installedNow: number;
    paidNow: number;
    /** WON dispute amounts per currency, never added across currencies. Largest first. */
    recovered: Array<{ currencyCode: string; cents: number; disputes: number }>;
    /** Disputes with evidence sent. */
    answered: number;
    /** No evidence sent and closed as lost, or still open past the deadline. */
    expiredUnanswered: number;
  };
  note: string;
}

const COHORT_KEYS = ["installed", "synced", "setupComplete", "packBuilt", "submitted", "paidNow", "uninstalled7d", "reviewAsked"] as const;

/** Monday 00:00 UTC of the week holding `d`. */
function weekStart(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

/** Weekly install cohorts for the last `weeks` weeks (this week included), plus all-time totals. */
export async function appFunnelReport(now = new Date(), weeks = APP_FUNNEL_WEEKS): Promise<AppFunnelReport> {
  const start = new Date(weekStart(now).getTime() - (weeks - 1) * 7 * DAY_MS);
  const cohortShop = { isDemo: false, installedAt: { gte: start } };

  const [shops, activity, drafts] = await Promise.all([
    prisma.shop.findMany({
      where: cohortShop,
      select: {
        id: true,
        installedAt: true,
        uninstalledAt: true,
        lastSyncedAt: true,
        supportEmail: true,
        refundPolicy: true,
        shippingPolicy: true,
        plan: true,
        reviewRequestedAt: true,
      },
    }),
    // First pack / submission per shop since the window opened.
    prisma.activity.groupBy({
      by: ["shopId", "kind"],
      where: { kind: { in: ["pack_built", "submitted"] }, createdAt: { gte: start }, shop: cohortShop },
      _min: { createdAt: true },
    }),
    prisma.evidenceDraft.findMany({
      where: { submittedAt: { gte: start }, dispute: { shop: cohortShop } },
      select: { submittedAt: true, dispute: { select: { shopId: true } } },
    }),
  ]);

  const firstPack = new Map<string, Date>();
  const firstSubmit = new Map<string, Date>();
  const earliest = (m: Map<string, Date>, id: string, at: Date | null | undefined) => {
    if (at && (!m.has(id) || at < m.get(id)!)) m.set(id, at);
  };
  for (const a of activity) earliest(a.kind === "pack_built" ? firstPack : firstSubmit, a.shopId, a._min.createdAt);
  for (const d of drafts) earliest(firstSubmit, d.dispute.shopId, d.submittedAt);

  // A reinstall resets installedAt, so an event from before it can be the
  // earliest. Rare: look those few shops up again from their install time.
  const byId = new Map(shops.map((s) => [s.id, s]));
  const recheck = async (m: Map<string, Date>, kind: "pack_built" | "submitted") => {
    for (const [id, at] of m) {
      const s = byId.get(id);
      if (!s || at >= s.installedAt) continue;
      m.delete(id);
      const [act, draft] = await Promise.all([
        prisma.activity.findFirst({
          where: { shopId: id, kind, createdAt: { gte: s.installedAt } },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        }),
        kind === "submitted"
          ? prisma.evidenceDraft.findFirst({
              where: { submittedAt: { gte: s.installedAt }, dispute: { shopId: id } },
              orderBy: { submittedAt: "asc" },
              select: { submittedAt: true },
            })
          : null,
      ]);
      earliest(m, id, act?.createdAt);
      earliest(m, id, draft?.submittedAt);
    }
  };
  await recheck(firstPack, "pack_built");
  await recheck(firstSubmit, "submitted");

  const cohorts: AppCohort[] = [];
  const index = new Map<string, AppCohort>();
  for (let i = 0; i < weeks; i++) {
    const week = new Date(start.getTime() + i * 7 * DAY_MS).toISOString().slice(0, 10);
    const row = { week, ...Object.fromEntries(COHORT_KEYS.map((k) => [k, 0])) } as AppCohort;
    cohorts.push(row);
    index.set(week, row);
  }
  const within = (at: Date | undefined, from: Date, days: number) =>
    Boolean(at) && at!.getTime() >= from.getTime() && at!.getTime() - from.getTime() <= days * DAY_MS;

  for (const s of shops) {
    const row = index.get(weekStart(s.installedAt).toISOString().slice(0, 10));
    if (!row) continue;
    const guide = setupGuide(
      {
        lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
        supportEmail: s.supportEmail,
        refundPolicy: s.refundPolicy,
        shippingPolicy: s.shippingPolicy,
        plan: s.plan,
        setupDismissedAt: null,
      },
      "",
    );
    const stepDone = (id: string) => guide.steps.some((st) => st.id === id && st.done);
    row.installed++;
    if (s.lastSyncedAt) row.synced++;
    if (stepDone("contact") && stepDone("policies")) row.setupComplete++;
    if (within(firstPack.get(s.id), s.installedAt, ACTIVATION_DAYS)) row.packBuilt++;
    if (within(firstSubmit.get(s.id), s.installedAt, ACTIVATION_DAYS)) row.submitted++;
    if (!s.uninstalledAt && s.plan !== "free") row.paidNow++;
    if (within(s.uninstalledAt ?? undefined, s.installedAt, EARLY_UNINSTALL_DAYS)) row.uninstalled7d++;
    if (s.reviewRequestedAt) row.reviewAsked++;
  }

  const real = { shop: { isDemo: false } };
  const [shopCount, installedNow, paidNow, won, answered, expiredUnanswered] = await Promise.all([
    prisma.shop.count({ where: { isDemo: false } }),
    prisma.shop.count({ where: { isDemo: false, uninstalledAt: null } }),
    prisma.shop.count({ where: { isDemo: false, uninstalledAt: null, plan: { not: "free" } } }),
    prisma.dispute.groupBy({
      by: ["currencyCode"],
      where: { ...real, status: "WON" },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
    prisma.dispute.count({ where: { ...real, evidenceSentOn: { not: null } } }),
    prisma.dispute.count({
      where: {
        ...real,
        evidenceSentOn: null,
        OR: [{ status: "LOST" }, { status: "NEEDS_RESPONSE", evidenceDueBy: { lt: now } }],
      },
    }),
  ]);

  return {
    since: start.toISOString().slice(0, 10),
    weeks,
    cohorts,
    totals: {
      shops: shopCount,
      installedNow,
      paidNow,
      recovered: won
        .map((w) => ({ currencyCode: w.currencyCode, cents: w._sum.amountCents ?? 0, disputes: w._count._all }))
        .sort((a, b) => b.cents - a.cents || a.currencyCode.localeCompare(b.currencyCode)),
      answered,
      expiredUnanswered,
    },
    note: APP_FUNNEL_NOTE,
  };
}

/** The cohort table as CSV, one row per week, header first. */
export function appCohortsCsv(report: AppFunnelReport): string {
  const header = ["week", ...COHORT_KEYS].join(",");
  return [header, ...report.cohorts.map((c) => [c.week, ...COHORT_KEYS.map((k) => c[k])].join(","))].join("\n") + "\n";
}
