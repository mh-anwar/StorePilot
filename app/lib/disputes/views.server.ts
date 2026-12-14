// Read models for the UI: the inbox, the dashboard numbers, and the detail page.
// Everything returned here is plain JSON so it can cross the loader boundary.

import prisma from "../../db.server";
import { planFor, packsRemaining } from "../billing/plans";
import type { StoreContext } from "../context.server";
import { UserFacingError } from "../errors";
import type { CsvDispute } from "./csv";
import { countUrgent, daysLeft, dueByText, hoursLeft, isAnswerable, lockedReason } from "./deadline";
import { reasonLabel } from "./evidence";
import {
  crossStoreRate,
  isAnsweredOutcome,
  outcomesByMonth,
  outcomesByReason,
  reasonHistory,
  type DisputeBenchmark,
  type MonthBucket,
  type ReasonBucket,
} from "./stats";
import { addAmount, type CurrencyAmount, type MoneyTotal } from "./money";
import { matchesSearch, statusWhere, type InboxTab } from "./inbox-query";
import { assessmentOf, draftView, packsUsed, parseJson, snapshotOf, type DraftView } from "./records.server";
import type { DisputeReason, OrderSnapshot } from "./types";
import { pickMostUrgent } from "../onboarding";

export type { InboxTab };

export interface InboxRow {
  id: string;
  orderName: string | null;
  reason: string;
  reasonLabel: string;
  type: string;
  status: string;
  amountCents: number;
  currencyCode: string;
  initiatedAt: string;
  evidenceDueBy: string | null;
  daysLeft: number | null;
  /** Whole hours to the deadline (negative once passed); null unless the dispute needs a response. */
  hoursLeft: number | null;
  /** "Dec 10, 11:59 PM EST" in the shop's zone; null unless the dispute needs a response. */
  dueBy: string | null;
  score: number | null;
  recommendation: string | null;
  decision: string | null;
  hasDraft: boolean;
}

/** The most rows the inbox shows at once; search and Export CSV reach the rest. */
export const INBOX_ROW_CAP = 200;

/** Columns the inbox table shows. The pack JSON is read only to search customer names. */
const INBOX_SELECT = {
  id: true,
  shopifyId: true,
  orderName: true,
  reason: true,
  type: true,
  status: true,
  amountCents: true,
  currencyCode: true,
  initiatedAt: true,
  evidenceDueBy: true,
  evidenceSentOn: true,
  redactedAt: true,
  score: true,
  recommendation: true,
  decision: true,
  _count: { select: { drafts: true } },
} as const;

/** Customer name and email from a stored evidence pack, for search. */
function customerOf(snapshot: string | null) {
  const customer = parseJson<OrderSnapshot>(snapshot)?.customer;
  return {
    customerName: [customer?.firstName, customer?.lastName].filter(Boolean).join(" "),
    customerEmail: customer?.email,
  };
}

export async function listDisputes(ctx: StoreContext, tab: InboxTab = "open", q = ""): Promise<InboxRow[]> {
  const searching = q.trim() !== "";
  const where = { shopId: ctx.shop.id, ...statusWhere(tab) };
  const orderBy = tab === "open" ? [{ evidenceDueBy: "asc" as const }] : [{ initiatedAt: "desc" as const }];
  let rows;
  if (searching) {
    // Customer names live in the evidence pack JSON, so search filters in memory
    // over a wider window than the plain list shows.
    const wide = await prisma.dispute.findMany({ where, orderBy, select: { ...INBOX_SELECT, snapshot: true }, take: 2000 });
    rows = wide
      .filter((r) => matchesSearch({ orderName: r.orderName, shopifyId: r.shopifyId, ...customerOf(r.snapshot) }, q))
      .slice(0, INBOX_ROW_CAP);
  } else {
    rows = await prisma.dispute.findMany({ where, orderBy, select: INBOX_SELECT, take: INBOX_ROW_CAP });
  }
  const now = new Date();
  if (tab === "open") {
    // Disputes that can still be answered first (nearest deadline first);
    // accepted and past-deadline ones after them. The sort is stable.
    rows = [...rows].sort((a, b) => Number(!isAnswerable(a, now)) - Number(!isAnswerable(b, now)));
  }
  return rows.map((r) => ({
    id: r.id,
    orderName: r.orderName,
    reason: r.reason,
    reasonLabel: reasonLabel(r.reason as DisputeReason),
    type: r.type,
    status: r.status,
    amountCents: r.amountCents,
    currencyCode: r.currencyCode,
    initiatedAt: r.initiatedAt.toISOString(),
    evidenceDueBy: r.evidenceDueBy?.toISOString() ?? null,
    daysLeft: r.status === "NEEDS_RESPONSE" ? daysLeft(r.evidenceDueBy, now) : null,
    hoursLeft: r.status === "NEEDS_RESPONSE" ? hoursLeft(r.evidenceDueBy, now) : null,
    dueBy: r.status === "NEEDS_RESPONSE" ? dueByText(r.evidenceDueBy, ctx.shop.timezone) : null,
    score: r.score,
    recommendation: r.recommendation,
    decision: r.decision,
    hasDraft: r._count.drafts > 0,
  }));
}

/**
 * Every dispute in this store matching the inbox filters, for the CSV export.
 * Scoped to ctx.shop like every other read here; capped well above any
 * real store's volume.
 */
/** How many disputes a tab holds, asked only when the inbox list hit INBOX_ROW_CAP. */
export async function countDisputes(ctx: StoreContext, tab: InboxTab): Promise<number> {
  return prisma.dispute.count({ where: { shopId: ctx.shop.id, ...statusWhere(tab) } });
}

export async function exportDisputes(ctx: StoreContext, tab: InboxTab = "all", q = ""): Promise<CsvDispute[]> {
  const searching = q.trim() !== "";
  const rows = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id, ...statusWhere(tab) },
    orderBy: [{ initiatedAt: "desc" }],
    // Only the CSV's columns; the pack JSON only when searching customer names.
    select: {
      shopifyId: true,
      orderName: true,
      type: true,
      reason: true,
      networkReasonCode: true,
      status: true,
      amountCents: true,
      currencyCode: true,
      initiatedAt: true,
      evidenceDueBy: true,
      evidenceSentOn: true,
      finalizedOn: true,
      decision: true,
      score: true,
      snapshot: searching,
    },
    take: 10_000,
  });
  return rows
    .filter((r) => !searching || matchesSearch({ orderName: r.orderName, shopifyId: r.shopifyId, ...customerOf(r.snapshot ?? null) }, q))
    .map((r) => ({
      shopifyId: r.shopifyId,
      orderName: r.orderName,
      type: r.type,
      reason: r.reason,
      reasonLabel: reasonLabel(r.reason as DisputeReason),
      networkReasonCode: r.networkReasonCode,
      status: r.status,
      amountCents: r.amountCents,
      currencyCode: r.currencyCode,
      initiatedAt: r.initiatedAt,
      evidenceDueBy: r.evidenceDueBy,
      evidenceSentOn: r.evidenceSentOn,
      finalizedOn: r.finalizedOn,
      decision: r.decision,
      score: r.score,
    }));
}

export interface DashboardStats {
  total: number; // every dispute on record, any status
  /** Disputes the merchant can still answer (isAnswerable); atStakeCents is their amount. */
  open: number;
  /** Needing a response in Shopify's eyes but not counted in `open`: marked to accept, or past the deadline. */
  openAccepted: number;
  dueSoon: number; // open, due within 3 days (see countUrgent)
  /** Open, not accepted or answered, due within the next 24 hours. */
  dueToday: number;
  /** Open, not accepted or answered, deadline already passed (Shopify hasn't closed it yet). */
  overdue: number;
  // Amounts are in the shop's currency only (currencyCode below); disputes in
  // other currencies are in `other`, per currency, and never added in.
  atStakeCents: number; // open amount
  recoveredCents: number; // won amount
  lostCents: number;
  /** Lost disputes that never got a response: the money StorePilot exists to save. */
  unanswered: number;
  unansweredCents: number;
  /** Every win and loss, answered or not (Recovered, Lost). */
  won: number;
  lost: number;
  /** Wins and losses of disputes that got a response (isAnsweredOutcome): the win rate is of these. */
  answeredWon: number;
  answeredLost: number;
  winRate: number | null; // 0..100, of answered decided disputes
  currencyCode: string;
  /** Disputes in currencies other than the shop's, for the same four amounts. */
  other: { atStake: CurrencyAmount[]; recovered: CurrencyAmount[]; lost: CurrencyAmount[]; unanswered: CurrencyAmount[] };
  plan: { key: string; label: string; packsUsed: number; packsLimit: number | null; packsLeft: number | null };
  lastSyncedAt: string | null;
  /** The last 6 months, oldest first: outcomes by the month they closed. */
  byMonth: MonthBucket[];
  /** Every reason code seen, most disputes first. */
  byReason: Array<ReasonBucket & { label: string }>;
}

const zero = (): MoneyTotal => ({ cents: 0, other: [] });

export async function dashboardStats(ctx: StoreContext): Promise<DashboardStats> {
  const rows = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id },
    select: {
      status: true,
      amountCents: true,
      currencyCode: true,
      evidenceDueBy: true,
      decision: true,
      evidenceSentOn: true,
      reason: true,
      initiatedAt: true,
      finalizedOn: true,
      redactedAt: true,
    },
  });
  const now = new Date();
  const cur = ctx.shop.currencyCode;
  const atStake = zero(), recovered = zero(), lostMoney = zero(), unansweredMoney = zero();
  let open = 0, openAccepted = 0, won = 0, lost = 0, unanswered = 0, answeredWon = 0, answeredLost = 0;
  for (const r of rows) {
    if (isAnsweredOutcome(r)) {
      if (r.status === "WON") answeredWon++;
      else answeredLost++;
    }
    if (r.status === "NEEDS_RESPONSE") {
      if (isAnswerable(r, now)) {
        open++;
        addAmount(atStake, r.amountCents, r.currencyCode, cur);
      } else if (r.decision === "ACCEPT") openAccepted++;
    } else if (r.status === "WON") {
      won++;
      addAmount(recovered, r.amountCents, r.currencyCode, cur);
    } else if (r.status === "LOST") {
      lost++;
      addAmount(lostMoney, r.amountCents, r.currencyCode, cur);
      if (!r.evidenceSentOn && r.decision !== "ACCEPT") {
        unanswered++;
        addAmount(unansweredMoney, r.amountCents, r.currencyCode, cur);
      }
    }
  }
  const urgent = countUrgent(rows, now);
  const plan = planFor(ctx.shop.plan);
  const used = await packsUsed(ctx.shop.id);
  const unlimited = !Number.isFinite(plan.packsPerMonth);
  return {
    total: rows.length,
    open,
    openAccepted,
    dueSoon: urgent.dueSoon,
    dueToday: urgent.dueToday,
    overdue: urgent.overdue,
    atStakeCents: atStake.cents,
    recoveredCents: recovered.cents,
    lostCents: lostMoney.cents,
    unanswered,
    unansweredCents: unansweredMoney.cents,
    won,
    lost,
    answeredWon,
    answeredLost,
    winRate: answeredWon + answeredLost ? Math.round((answeredWon / (answeredWon + answeredLost)) * 100) : null,
    currencyCode: cur,
    other: {
      atStake: atStake.other,
      recovered: recovered.other,
      lost: lostMoney.other,
      unanswered: unansweredMoney.other,
    },
    plan: {
      key: plan.key,
      label: plan.label,
      packsUsed: used,
      packsLimit: unlimited ? null : plan.packsPerMonth,
      packsLeft: unlimited ? null : packsRemaining(plan, used),
    },
    lastSyncedAt: ctx.shop.lastSyncedAt?.toISOString() ?? null,
    byMonth: outcomesByMonth(rows, 6, now, cur),
    byReason: outcomesByReason(rows, cur).map((b) => ({ ...b, label: reasonLabel(b.reason as DisputeReason) })),
  };
}

/** The store's own numbers, shown on the Plans page as the reason to pick a plan. */
export function plansRecord(stats: DashboardStats) {
  return {
    recoveredCents: stats.recoveredCents,
    won: stats.won,
    unanswered: stats.unanswered,
    unansweredCents: stats.unansweredCents,
    atStakeCents: stats.atStakeCents,
    open: stats.open,
    currencyCode: stats.currencyCode,
    other: stats.other,
  };
}
export type PlansRecord = ReturnType<typeof plansRecord>;

/** A draft version without its text: the page lists versions but only shows one letter. */
export interface DraftMeta {
  id: string;
  version: number;
  source: DraftView["source"];
  savedToShopifyAt: string | null;
  submittedAt: string | null;
  createdAt: string;
}

const DRAFT_META = { id: true, version: true, source: true, savedToShopifyAt: true, submittedAt: true, createdAt: true } as const;

export async function disputeDetail(ctx: StoreContext, disputeId: string) {
  const mine = { disputeId, dispute: { shopId: ctx.shop.id } };
  // One round trip: the dispute with its latest draft and timeline, the
  // version list without the letters, and the submitted version's letter.
  const [row, versions, submitted] = await Promise.all([
    prisma.dispute.findFirst({
      where: { id: disputeId, shopId: ctx.shop.id },
      include: {
        drafts: { orderBy: { version: "desc" }, take: 1 },
        activities: { orderBy: { createdAt: "desc" }, take: 30 },
      },
    }),
    prisma.evidenceDraft.findMany({ where: mine, orderBy: { version: "desc" }, take: 20, select: DRAFT_META }),
    prisma.evidenceDraft.findFirst({ where: { ...mine, submittedAt: { not: null } }, orderBy: { version: "desc" } }),
  ]);
  if (!row) throw new UserFacingError("Dispute not found.");
  const editable = lockedReason(row) === null;
  return {
    dispute: {
      id: row.id,
      shopifyId: row.shopifyId,
      orderId: row.orderId,
      orderName: row.orderName,
      type: row.type,
      status: row.status,
      reason: row.reason,
      reasonLabel: reasonLabel(row.reason as DisputeReason),
      networkReasonCode: row.networkReasonCode,
      amountCents: row.amountCents,
      currencyCode: row.currencyCode,
      initiatedAt: row.initiatedAt.toISOString(),
      evidenceDueBy: row.evidenceDueBy?.toISOString() ?? null,
      evidenceSentOn: row.evidenceSentOn?.toISOString() ?? null,
      finalizedOn: row.finalizedOn?.toISOString() ?? null,
      daysLeft: row.status === "NEEDS_RESPONSE" ? daysLeft(row.evidenceDueBy) : null,
      hoursLeft: row.status === "NEEDS_RESPONSE" ? hoursLeft(row.evidenceDueBy) : null,
      dueBy: dueByText(row.evidenceDueBy, ctx.shop.timezone),
      decision: row.decision,
      redactedAt: row.redactedAt?.toISOString() ?? null,
      snapshotAt: row.snapshotAt?.toISOString() ?? null,
      evidenceNotes: row.evidenceNotes ?? "",
    },
    editable,
    snapshot: snapshotOf(row),
    assessment: assessmentOf(row),
    /** The latest version, and the submitted one when that is older: the only letters the page shows. */
    drafts: [...row.drafts, ...(submitted && submitted.id !== row.drafts[0]?.id ? [submitted] : [])].map(draftView),
    /** Every version, newest first (up to 20), without the letters. */
    versions: versions.map(
      (v): DraftMeta => ({
        id: v.id,
        version: v.version,
        source: v.source as DraftView["source"],
        savedToShopifyAt: v.savedToShopifyAt?.toISOString() ?? null,
        submittedAt: v.submittedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
      }),
    ),
    activity: row.activities.map((a) => ({
      id: a.id,
      kind: a.kind,
      message: a.message,
      actor: a.actor,
      createdAt: a.createdAt.toISOString(),
    })),
    plan: planFor(ctx.shop.plan).key,
  };
}

export async function recentActivity(ctx: StoreContext, take = 8) {
  const rows = await prisma.activity.findMany({
    where: { shopId: ctx.shop.id },
    orderBy: { createdAt: "desc" },
    take,
  });
  return rows.map((a) => ({
    id: a.id,
    kind: a.kind,
    message: a.message,
    disputeId: a.disputeId,
    createdAt: a.createdAt.toISOString(),
  }));
}

// ---- Activation: the dispute to answer first ---------------------------------

/** The "Answer this one first" card on the inbox. */
export interface FirstDispute {
  id: string;
  orderName: string | null;
  /** Without an order there is nothing to build a pack from; the card just links to the dispute. */
  hasOrder: boolean;
  type: string;
  reasonLabel: string;
  amountCents: number;
  currencyCode: string;
  hoursLeft: number | null;
  score: number | null;
  recommendation: string | null;
  packBuilt: boolean;
  hasDraft: boolean;
}

/**
 * The open dispute in this store to answer first (pickMostUrgent), or null.
 * `excludeId` leaves one out: the dispute page asks for the next one after
 * the dispute it shows.
 */
export async function firstDisputeToAnswer(ctx: StoreContext, excludeId?: string): Promise<FirstDispute | null> {
  const rows = await prisma.dispute.findMany({
    where: {
      shopId: ctx.shop.id,
      status: "NEEDS_RESPONSE",
      evidenceSentOn: null,
      redactedAt: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: {
      id: true,
      orderId: true,
      orderName: true,
      type: true,
      status: true,
      reason: true,
      amountCents: true,
      currencyCode: true,
      evidenceDueBy: true,
      evidenceSentOn: true,
      redactedAt: true,
      decision: true,
      score: true,
      recommendation: true,
      snapshotAt: true,
      _count: { select: { drafts: true } },
    },
    take: 2000,
  });
  const r = pickMostUrgent(rows);
  if (!r) return null;
  return {
    id: r.id,
    orderName: r.orderName,
    hasOrder: Boolean(r.orderId),
    type: r.type,
    reasonLabel: reasonLabel(r.reason as DisputeReason),
    amountCents: r.amountCents,
    currencyCode: r.currencyCode,
    hoursLeft: hoursLeft(r.evidenceDueBy),
    score: r.score,
    recommendation: r.recommendation,
    packBuilt: Boolean(r.snapshotAt),
    hasDraft: r._count.drafts > 0,
  };
}

/** Disputes in this store with a response submitted through StorePilot. */
export async function submittedResponses(ctx: StoreContext): Promise<number> {
  return prisma.dispute.count({
    where: { shopId: ctx.shop.id, drafts: { some: { submittedAt: { not: null } } } },
  });
}

/**
 * Outcome benchmarks for a dispute of `reason`: the shop's own record on that
 * reason (answered, won, lost, pending, and which strong evidence went with
 * wins), plus the anonymized win rate across non-demo stores when enough of
 * them contribute (see crossStoreRate). Nothing about another store leaves
 * this function except that one rate and its dispute count.
 */
export async function disputeBenchmark(ctx: StoreContext, reason: string): Promise<DisputeBenchmark> {
  const [rows, network] = await Promise.all([
    prisma.dispute.findMany({
      where: { shopId: ctx.shop.id, reason },
      select: {
        status: true,
        reason: true,
        amountCents: true,
        currencyCode: true,
        initiatedAt: true,
        finalizedOn: true,
        evidenceSentOn: true,
        decision: true,
        assessment: true,
      },
    }),
    networkRate(reason),
  ]);
  const own = reasonHistory(
    rows.map((r) => {
      let checklist: Array<{ key: string; label: string; status: string }> | null = null;
      try {
        const parsed = r.assessment ? JSON.parse(r.assessment) : null;
        if (Array.isArray(parsed?.checklist)) checklist = parsed.checklist;
      } catch {
        // A damaged assessment only loses its evidence breakdown.
      }
      return { ...r, checklist };
    }),
    reason,
    ctx.shop.currencyCode,
  );
  return { reason, reasonLabel: reasonLabel(reason as DisputeReason), currencyCode: ctx.shop.currencyCode, own, network };
}

/**
 * The cross-store rate moves slowly and reads every store's disputes of the
 * reason, so it is computed at most once an hour per reason, per process.
 */
const NETWORK_RATE_TTL_MS = 60 * 60 * 1000;
const networkRates = new Map<string, { at: number; rate: Promise<DisputeBenchmark["network"]> }>();

/** For tests that change other stores' disputes between two reads. */
export function clearNetworkRateCache() {
  networkRates.clear();
}

function networkRate(reason: string, now = Date.now()): Promise<DisputeBenchmark["network"]> {
  const hit = networkRates.get(reason);
  if (hit && now - hit.at < NETWORK_RATE_TTL_MS) return hit.rate;
  const rate = prisma.dispute
    .groupBy({
      by: ["shopId", "status"],
      where: { reason, status: { in: ["WON", "LOST"] }, evidenceSentOn: { not: null }, shop: { isDemo: false } },
      _count: { _all: true },
    })
    .then((counts) =>
      crossStoreRate(
        counts.map((c) => ({ shopId: c.shopId, status: c.status, count: c._count._all })),
        reason,
      ),
    );
  networkRates.set(reason, { at: now, rate });
  // A failed read isn't cached.
  rate.catch(() => networkRates.delete(reason));
  return rate;
}
