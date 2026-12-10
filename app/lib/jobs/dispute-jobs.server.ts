// dispute.process: the slow half of a disputes/create or disputes/update
// webhook (re-read over GraphQL, evidence pack, auto-draft). The webhook route
// stores the dispute from the payload and queues this; see sync.server.ts.

import type { Shop } from "@prisma/client";
import { createHash } from "node:crypto";
import prisma from "../../db.server";
import { finishDisputeWebhook, type FinishInput } from "../disputes/sync.server";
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
