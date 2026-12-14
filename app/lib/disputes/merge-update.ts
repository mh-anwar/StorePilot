// How a dispute read from Shopify (a sync, a GraphQL re-read, or a bare
// webhook body) is merged into the row we already have. Pure: no I/O.
//
// Webhook deliveries arrive late and out of order, and when the GraphQL
// re-read fails we only have the REST body, which can be stale and lacks some
// fields. So the merge never moves a dispute backwards and never blanks out
// something we already know.

import type { Dispute } from "@prisma/client";
import { disputeProvenance } from "../shopify/normalize";
import type { RemoteDispute } from "./types";

export const FINAL_STATUSES: readonly string[] = ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"];

/** NEEDS_RESPONSE < UNDER_REVIEW < any final outcome. */
export function statusRank(status: string): number {
  if (FINAL_STATUSES.includes(status)) return 2;
  return status === "UNDER_REVIEW" ? 1 : 0;
}

export type ExistingDispute = Pick<
  Dispute,
  | "status"
  | "type"
  | "reason"
  | "networkReasonCode"
  | "amountCents"
  | "currencyCode"
  | "initiatedAt"
  | "evidenceDueBy"
  | "evidenceSentOn"
  | "finalizedOn"
  | "evidenceId"
  | "orderId"
  | "orderName"
>;

export type DisputeUpdate = ExistingDispute;

const date = (s: string | null) => (s ? new Date(s) : null);
const earlier = (a: Date, b: Date) => (a < b ? a : b);

/**
 * The row data to write for `incoming` over `existing`:
 * - Status never goes back to an earlier stage once we know it moved on
 *   (a final outcome, or evidence sent). One final outcome may replace another
 *   (a win reversed to a loss). A stale webhook body can't lower the status at
 *   all; only a fresh GraphQL read can move "under review" back to "needs response".
 * - A status Shopify sent that we don't know keeps the stored one.
 * - Dates, ids and the order name are only ever filled in, never cleared.
 * - A webhook body never changes the dispute's type, amount, currency or
 *   (when it has none) reason: those don't change, and a missing value there
 *   reads as a default.
 */
export function mergeDisputeUpdate(existing: ExistingDispute, incoming: RemoteDispute): DisputeUpdate {
  const { fromPayload, statusKnown } = disputeProvenance(incoming);
  const submitted = Boolean(existing.evidenceSentOn);
  const existingRank = Math.max(statusRank(existing.status), existing.finalizedOn ? 2 : 0, submitted ? 1 : 0);
  const incomingRank = statusRank(incoming.status);
  const lowered = fromPayload
    ? incomingRank < existingRank
    : // A fresh read may say "needs response" after "under review" (we never sent evidence),
      // but never reopens a submitted or closed dispute.
      incomingRank < existingRank && (existingRank === 2 || submitted);
  const keepStatus = !statusKnown || lowered;

  return {
    status: keepStatus ? existing.status : incoming.status,
    type: fromPayload ? existing.type : incoming.type,
    reason: fromPayload && incoming.reason === "GENERAL" ? existing.reason : incoming.reason,
    networkReasonCode: incoming.networkReasonCode ?? existing.networkReasonCode,
    amountCents: fromPayload ? existing.amountCents : incoming.amountCents,
    currencyCode: fromPayload ? existing.currencyCode : incoming.currencyCode,
    // A dispute's start date never changes, but a webhook without one is
    // read as "now". That guess is always later than the real date.
    initiatedAt: earlier(new Date(incoming.initiatedAt), existing.initiatedAt),
    evidenceDueBy: date(incoming.evidenceDueBy) ?? existing.evidenceDueBy,
    evidenceSentOn: date(incoming.evidenceSentOn) ?? existing.evidenceSentOn,
    finalizedOn: keepStatus ? existing.finalizedOn : (date(incoming.finalizedOn) ?? existing.finalizedOn),
    evidenceId: incoming.evidenceId ?? existing.evidenceId,
    orderId: incoming.order?.id ?? existing.orderId,
    orderName: incoming.order?.name || existing.orderName,
  };
}

/** True when writing `update` would change anything stored in `existing`. Dates compare by instant. */
export function changesDispute(existing: ExistingDispute, update: DisputeUpdate): boolean {
  for (const key of Object.keys(update) as Array<keyof DisputeUpdate>) {
    const a = existing[key];
    const b = update[key];
    if (a instanceof Date || b instanceof Date) {
      if ((a instanceof Date ? a.getTime() : a) !== (b instanceof Date ? b.getTime() : b)) return true;
    } else if (a !== b) return true;
  }
  return false;
}
