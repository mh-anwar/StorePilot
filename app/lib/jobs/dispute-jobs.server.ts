// dispute.process: the slow half of a disputes/create or disputes/update
// webhook (re-read over GraphQL, evidence pack, auto-draft). The webhook route
// stores the dispute from the payload and queues this; see sync.server.ts.

import type { Job, Shop } from "@prisma/client";
import { createHash } from "node:crypto";
import prisma from "../../db.server";
import { packsRemaining, planFor } from "../billing/plans";
import type { StoreContext } from "../context.server";
import { prepareCandidates, prepareDispute } from "../disputes/prepare.server";
import { packsUsed } from "../disputes/records.server";
import { finishDisputeWebhook, type FinishInput } from "../disputes/sync.server";
import { UserFacingError } from "../errors";
import type { DisputeWebhookPayload } from "../shopify/normalize";
import { adminForShop } from "./admin.server";
import { enqueueJob } from "./queue.server";
import { PermanentJobError, type JobRun } from "./types";

export const DISPUTE_PROCESS = "dispute.process";

/**
 * Same delivery = same key, so Shopify's retries and duplicate deliveries
 * queue one job. Without a delivery id, the topic, dispute and the fields
 * that change between real updates stand in for it.
 */
export function disputeJobKey(
  shop: Pick<Shop, "id">,
  topic: string,
  payload: DisputeWebhookPayload,
  webhookId?: string | null,
): string {
  if (webhookId) return `webhook:${webhookId}`;
  const p = payload as DisputeWebhookPayload & { updated_at?: string | null };
  const version =
    p.updated_at ??
    createHash("sha256")
      .update(JSON.stringify([p.status ?? null, p.evidence_sent_on ?? null, p.finalized_on ?? null, p.evidence_due_by ?? null]))
      .digest("hex")
      .slice(0, 16);
  return `${DISPUTE_PROCESS}:${shop.id}:${topic}:${p.admin_graphql_api_id ?? p.id}:${version}`;
}

/** True for disputes/create in either spelling (the Shopify library hands the topic over as DISPUTES_CREATE). */
export function isDisputeCreateTopic(topic: string): boolean {
  return topic.trim().toUpperCase().replace(/[/.]/g, "_") === "DISPUTES_CREATE";
}

export function queueDisputeProcess(shop: Pick<Shop, "id">, input: FinishInput, dedupeKey: string) {
  return enqueueJob({ kind: DISPUTE_PROCESS, shopId: shop.id, payload: input, dedupeKey });
}

function parseInput(payload: unknown): FinishInput {
  const p = payload as Partial<FinishInput> | null;
  if (!p || typeof p.shopifyId !== "string") throw new PermanentJobError("dispute.process: payload has no shopifyId");
  return { shopifyId: p.shopifyId, created: Boolean(p.created) };
}

export async function runDisputeProcess(run: JobRun) {
  const input = parseInput(run.payload);
  if (!run.job.shopId) throw new PermanentJobError("dispute.process: job has no shop");
  const shop = await prisma.shop.findUnique({ where: { id: run.job.shopId } });
  // Uninstalled or deleted since the webhook: nothing to do. Demo shops never queue.
  if (!shop || shop.uninstalledAt || shop.isDemo) return;
  const admin = await adminForShop(shop);
  if (!admin) {
    console.warn(`[jobs] no Admin API access for ${shop.domain}; dispute ${input.shopifyId} not processed`);
    return;
  }
  await finishDisputeWebhook({ shop, admin, actor: "system", isDemo: false }, input, { lastAttempt: run.lastAttempt });
}

// ---- dispute.prepare: the inbox's "Prepare all" -----------------------------
//
// One job per dispute. The handler calls prepareDispute, the same function as
// the dispute card's "Prepare response", so a click and a job racing on one
// dispute write one draft and charge one pack. A job that finds the claim
// taken retries later and then finds the draft already there.

export const DISPUTE_PREPARE = "dispute.prepare";
const ACTIVE = ["queued", "running"];

export interface PreparePayload {
  disputeId: string;
}

/** Ids of this shop's disputes with a prepare job waiting or running (the inbox's "Preparing…"). */
export async function activePrepareDisputeIds(shopId: string): Promise<string[]> {
  const jobs = await prisma.job.findMany({
    where: { shopId, kind: DISPUTE_PREPARE, status: { in: ACTIVE } },
    select: { payload: true },
  });
  const ids = new Set<string>();
  for (const j of jobs) {
    try {
      const p = JSON.parse(j.payload) as Partial<PreparePayload>;
      if (typeof p.disputeId === "string") ids.add(p.disputeId);
    } catch {
      // Not ours to judge here; the worker fails it.
    }
  }
  return [...ids];
}

export interface QueuePrepareResult {
  jobs: Job[];
  /** Disputes left out because the plan's packs ran out. */
  leftOut: number;
}

/**
 * Queues a prepare job for every open dispute that needs one, nearest
 * deadline first, skipping disputes already being prepared. Each dispute
 * without a pack uses one of the month's packs, so a limited plan stops at
 * the packs left (counting packs that jobs already queued will use); disputes
 * whose pack is built cost nothing and always go in.
 */
/**
 * `inRequest`: the request runs these jobs itself (demo, practice, JOBS=inline).
 * They're queued RESERVE_MS ahead so the background loop can't claim one first:
 * for a demo store it would find no in-memory Admin API, skip the dispute and
 * mark the job done. If the request dies, the loop picks them up after that.
 */
export const RESERVE_MS = 5 * 60_000;

export async function queuePrepareAll(
  ctx: StoreContext,
  now = new Date(),
  opts: { inRequest?: boolean } = {},
): Promise<QueuePrepareResult> {
  const [candidates, active, used] = await Promise.all([
    prepareCandidates(ctx, now),
    activePrepareDisputeIds(ctx.shop.id),
    packsUsed(ctx.shop.id, now),
  ]);
  const busy = new Set(active);
  const pendingPacks = active.length
    ? await prisma.dispute.count({ where: { shopId: ctx.shop.id, id: { in: active }, snapshotAt: null } })
    : 0;
  let packsLeft = packsRemaining(planFor(ctx.shop.plan), used) - pendingPacks;
  const chosen: string[] = [];
  let leftOut = 0;
  for (const c of candidates) {
    if (busy.has(c.id)) continue;
    if (!c.packBuilt) {
      if (packsLeft <= 0) {
        leftOut++;
        continue;
      }
      packsLeft--;
    }
    chosen.push(c.id);
  }
  const jobs: Job[] = [];
  // The queue runs jobs oldest runAfter first: space them a millisecond apart,
  // all in the past, so the nearest deadline goes first and all are due now.
  const minute = Math.floor(now.getTime() / 60_000);
  for (const [i, disputeId] of chosen.entries()) {
    const payload: PreparePayload = { disputeId };
    const { job } = await enqueueJob({
      kind: DISPUTE_PREPARE,
      shopId: ctx.shop.id,
      payload,
      // A double click within the minute queues nothing twice. A later click
      // (after a failed job) can queue it again.
      dedupeKey: `${DISPUTE_PREPARE}:${disputeId}:${minute}`,
      runAfter: new Date(now.getTime() - (chosen.length - i) + (opts.inRequest ? RESERVE_MS : 0)),
      maxAttempts: 4,
    });
    jobs.push(job);
  }
  return { jobs, leftOut };
}

function parsePrepare(payload: unknown): PreparePayload {
  const p = payload as Partial<PreparePayload> | null;
  if (!p || typeof p.disputeId !== "string") throw new PermanentJobError("dispute.prepare: payload has no disputeId");
  return { disputeId: p.disputeId };
}

/**
 * The job handler. `ctx` is passed when the job runs inside the request that
 * queued it (the demo, whose Admin API lives in memory, and JOBS=inline);
 * otherwise the shop's offline Admin API is used.
 */
export async function runDisputePrepare(run: JobRun, opts: { ctx?: StoreContext } = {}) {
  const { disputeId } = parsePrepare(run.payload);
  if (!run.job.shopId) throw new PermanentJobError("dispute.prepare: job has no shop");
  let ctx = opts.ctx;
  if (ctx && ctx.shop.id !== run.job.shopId) throw new PermanentJobError("dispute.prepare: job belongs to another shop");
  if (!ctx) {
    const shop = await prisma.shop.findUnique({ where: { id: run.job.shopId } });
    // Uninstalled since, or a demo store (only reachable inside its own request).
    if (!shop || shop.uninstalledAt || shop.isDemo) return;
    const admin = await adminForShop(shop);
    if (!admin) {
      console.warn(`[jobs] no Admin API access for ${shop.domain}; dispute ${disputeId} not prepared`);
      return;
    }
    ctx = { shop, admin, actor: "system", isDemo: false };
  }
  let outcome;
  try {
    outcome = await prepareDispute(ctx, disputeId);
  } catch (error) {
    // No order, Shopify didn't return it, data erased: retrying won't help.
    if (error instanceof UserFacingError) throw new PermanentJobError(error.message);
    throw error;
  }
  if (outcome.ok) return;
  // A click on the card (or another job) holds the claim: come back later and find its draft.
  if (outcome.code === "busy") throw new Error(outcome.error);
  // Locked, gone, or out of packs since it was queued: nothing to retry.
  throw new PermanentJobError(outcome.error);
}
