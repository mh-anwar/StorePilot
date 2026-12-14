// Keeps the local Dispute table in step with Shopify: a full sync on install
// and on demand, plus disputes/create and disputes/update webhooks.

import type { Dispute } from "@prisma/client";
import prisma from "../../db.server";
import { planFor } from "../billing/plans";
import { UserFacingError } from "../errors";
import { logActivity, type StoreContext } from "../context.server";
import { fetchAllDisputes, fetchDispute } from "../shopify/api.server";
import { disputeFromWebhook, type DisputeWebhookPayload } from "../shopify/normalize";
import { formatMoney, reasonLabel } from "./evidence";
import { prepareDispute } from "./prepare.server";
import type { RemoteDispute } from "./types";
import { changesDispute, mergeDisputeUpdate } from "./merge-update";

export interface UpsertResult {
  row: Dispute;
  created: boolean;
  statusChanged: boolean;
  previousStatus: string | null;
}

function toRow(remote: RemoteDispute) {
  return {
    evidenceId: remote.evidenceId,
    orderId: remote.order?.id ?? null,
    orderName: remote.order?.name || null,
    type: remote.type,
    status: remote.status,
    reason: remote.reason,
    networkReasonCode: remote.networkReasonCode,
    amountCents: remote.amountCents,
    currencyCode: remote.currencyCode,
    initiatedAt: new Date(remote.initiatedAt),
    evidenceDueBy: remote.evidenceDueBy ? new Date(remote.evidenceDueBy) : null,
    evidenceSentOn: remote.evidenceSentOn ? new Date(remote.evidenceSentOn) : null,
    finalizedOn: remote.finalizedOn ? new Date(remote.finalizedOn) : null,
  };
}

export async function upsertDispute(ctx: StoreContext, remote: RemoteDispute, retried = false): Promise<UpsertResult> {
  const existing = await prisma.dispute.findUnique({
    where: { shopId_shopifyId: { shopId: ctx.shop.id, shopifyId: remote.id } },
  });
  const data = toRow(remote);
  if (!existing) {
    try {
      const row = await prisma.dispute.create({
        data: { ...data, shopId: ctx.shop.id, shopifyId: remote.id },
      });
      return { row, created: true, statusChanged: false, previousStatus: null };
    } catch (error) {
      // The same disputes/create often arrives twice at once (the webhook is
      // registered in shopify.app.toml and over the API). The loser updates
      // the row the winner just made instead of failing with a 500.
      if (!retried && (error as { code?: string }).code === "P2002") return upsertDispute(ctx, remote, true);
      throw error;
    }
  }
  // Late, out-of-order or stale deliveries never move a dispute backwards or
  // blank out what an earlier read filled in (rules in merge-update.ts).
  const merged = mergeDisputeUpdate(existing, remote);
  // A sync or the hourly reconcile mostly re-reads disputes that haven't
  // changed: skip the write (and SQLite's write lock) when nothing differs.
  if (!changesDispute(existing, merged)) {
    return { row: existing, created: false, statusChanged: false, previousStatus: existing.status };
  }
  const row = await prisma.dispute.update({ where: { id: existing.id }, data: merged });
  return {
    row,
    created: false,
    statusChanged: existing.status !== row.status,
    previousStatus: existing.status,
  };
}

const OUTCOME_TEXT: Record<string, string> = {
  WON: "won",
  LOST: "lost",
  ACCEPTED: "was accepted",
  CHARGE_REFUNDED: "closed because the charge was refunded",
  UNDER_REVIEW: "is under review by the bank",
};

async function logChanges(ctx: StoreContext, result: UpsertResult) {
  const { row } = result;
  const label = `${formatMoney(row.amountCents, row.currencyCode)} ${reasonLabel(row.reason as RemoteDispute["reason"])} dispute`;
  if (result.created) {
    await logActivity(ctx.shop.id, "dispute_opened", `New ${label}${row.orderName ? ` on ${row.orderName}` : ""}.`, {
      disputeId: row.id,
    });
  } else if (result.statusChanged) {
    const text = OUTCOME_TEXT[row.status] ?? `moved to ${row.status.toLowerCase()}`;
    const kind = ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"].includes(row.status) ? "outcome" : "dispute_updated";
    await logActivity(ctx.shop.id, kind, `The ${label} ${text}.`, {
      disputeId: row.id,
      meta: { from: result.previousStatus, to: row.status },
    });
  }
}

/** Full sync. Returns counts for the UI. */
export async function syncDisputes(ctx: StoreContext) {
  const remote = await fetchAllDisputes(ctx.admin);
  let created = 0;
  let updated = 0;
  for (const d of remote) {
    const result = await upsertDispute(ctx, d);
    if (result.created) created++;
    else if (result.statusChanged) updated++;
    await logChanges(ctx, result);
  }
  ctx.shop = await prisma.shop.update({
    where: { id: ctx.shop.id },
    data: { lastSyncedAt: new Date() },
  });
  await logActivity(ctx.shop.id, "synced", `Synced ${remote.length} disputes from Shopify (${created} new, ${updated} changed).`, {
    actor: ctx.actor,
  });
  return { total: remote.length, created, updated };
}

/** Someone else is preparing this dispute right now: the job queue comes back later. */
class PrepareBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepareBusyError";
  }
}

/**
 * Pro (and shops that left auto-draft on): have the pack ready before the
 * merchant opens the app. Only for a dispute we just learned about that still
 * needs a response.
 *
 * It goes through prepareDispute, the same function as "Prepare response" and
 * the bulk job, so it holds the `prepare:<id>` claim while it works: a click
 * on the dispute that arrived a moment ago and this auto-draft write one
 * draft, not two, and a job that runs twice (a crash after drafting) finds
 * the first run's draft and adds nothing.
 *
 * `onError: "swallow"` logs and moves on (a failed auto-draft is not worth
 * failing the webhook for). `"rethrow"` lets the job queue retry errors that
 * might be transient, and a claim someone else holds; errors written for the
 * merchant (plan limit, no order) never are, so those are always swallowed.
 */
async function autoDraftIfDue(
  ctx: StoreContext,
  row: Dispute,
  created: boolean,
  onError: "swallow" | "rethrow" = "swallow",
) {
  const plan = planFor(ctx.shop.plan);
  if (!(created && plan.autoDraft && ctx.shop.autoDraft && row.status === "NEEDS_RESPONSE")) return false;
  // The merchant already said they won't answer this one (a create redelivered after they decided).
  if (row.decision === "ACCEPT") return false;
  try {
    const outcome = await prepareDispute(ctx, row.id);
    if (outcome.ok) return outcome.drafted;
    if (outcome.code === "busy") throw new PrepareBusyError(outcome.error);
    // Locked, erased or out of packs since it arrived: nothing to draft.
    console.warn(`[webhook] auto-draft skipped for ${row.id}: ${outcome.error}`);
    // Out of packs is worth telling the merchant, who expects a ready draft (S74).
    if (outcome.code === "plan_limit") await noteAutoDraftFailed(ctx, row, outcome.error);
    return false;
  } catch (error) {
    if (onError === "rethrow" && !(error instanceof UserFacingError)) throw error;
    console.warn(`[webhook] auto-draft skipped for ${row.id}`, error);
    await noteAutoDraftFailed(ctx, row, error instanceof UserFacingError ? error.message : null);
    return false;
  }
}

/** A failed auto-draft goes on the dispute's timeline and the inbox's recent activity, not only the server log. */
async function noteAutoDraftFailed(ctx: StoreContext, row: Dispute, reason: string | null) {
  const why = reason ?? "Shopify didn't answer in time";
  await logActivity(
    ctx.shop.id,
    "error",
    `${row.orderName ?? "New dispute"}: StorePilot couldn't prepare the response automatically (${why.replace(/\.$/, "")}). Open the dispute to prepare it.`,
    { disputeId: row.id },
  ).catch((error) => console.error(`[webhook] could not log the failed auto-draft for ${row.id}`, error));
}

/** Stores a dispute and logs what changed. The one path for webhooks, jobs and reconciliation. */
export async function recordDispute(ctx: StoreContext, remote: RemoteDispute): Promise<UpsertResult> {
  const result = await upsertDispute(ctx, remote);
  await logChanges(ctx, result);
  return result;
}

/**
 * disputes/create and disputes/update, all in one go (the demo and tests).
 * The webhook body is the REST shape and lacks the evidence id, so we re-read
 * the dispute over GraphQL and fall back to the payload if that fails (the
 * next sync fills the gap). The live webhook route splits this in two:
 * acceptDisputeWebhook in the request, finishDisputeWebhook in a job.
 */
export async function handleDisputeWebhook(ctx: StoreContext, payload: DisputeWebhookPayload) {
  const fromPayload = disputeFromWebhook(payload);
  let remote = fromPayload;
  try {
    remote = (await fetchDispute(ctx.admin, fromPayload.id)) ?? fromPayload;
  } catch (error) {
    console.warn(`[webhook] could not re-read ${fromPayload.id}; using payload`, error);
  }
  const result = await recordDispute(ctx, remote);
  await autoDraftIfDue(ctx, result.row, result.created);
  return result;
}

/**
 * The fast half of a webhook: store what the payload says (no Shopify calls),
 * so the dispute shows up at once and Shopify gets its 200 in milliseconds.
 * Only needs the shop, not an Admin API client.
 */
export async function acceptDisputeWebhook(ctx: Pick<StoreContext, "shop">, payload: DisputeWebhookPayload) {
  return recordDispute(ctx as StoreContext, disputeFromWebhook(payload));
}

export interface FinishInput {
  shopifyId: string;
  /**
   * This is a new dispute: the delivery was a disputes/create, or
   * acceptDisputeWebhook inserted the row. The route sets it from both, so a
   * redelivered create (after a failed first try) still counts as new.
   */
  created: boolean;
}

/**
 * The slow half, run by the job queue: re-read the dispute over GraphQL (for
 * the evidence id, order name and the latest status), then auto-draft a new
 * dispute. `lastAttempt` decides what a failed re-read does: throw so the
 * queue retries, or on the last try carry on with what the payload gave us,
 * as handleDisputeWebhook always has.
 */
export async function finishDisputeWebhook(
  ctx: StoreContext,
  input: FinishInput,
  opts: { lastAttempt?: boolean } = {},
) {
  let result: UpsertResult | null = null;
  try {
    const remote = await fetchDispute(ctx.admin, input.shopifyId);
    if (remote) result = await recordDispute(ctx, remote);
  } catch (error) {
    if (!opts.lastAttempt) throw error;
    console.warn(`[webhook] could not re-read ${input.shopifyId}; using payload`, error);
  }
  const row =
    result?.row ??
    (await prisma.dispute.findUnique({
      where: { shopId_shopifyId: { shopId: ctx.shop.id, shopifyId: input.shopifyId } },
    }));
  if (!row) return { row: null, drafted: false };
  const created = input.created || Boolean(result?.created);
  const drafted = await autoDraftIfDue(ctx, row, created, opts.lastAttempt ? "swallow" : "rethrow");
  return { row, drafted };
}
