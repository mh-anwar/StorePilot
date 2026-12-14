// "Prepare response": build the evidence pack if it isn't built yet, then
// write the first draft. One function for the dispute card's button (the
// `prepare` detail intent) and the inbox's bulk "Prepare all" job, so the two
// can never both draft one dispute or both charge its pack.
//
// Also the selection rules for the inbox's bulk bar: which open disputes
// "Prepare all" covers, and which "Accept small ones" marks.

import prisma from "../../db.server";
import type { StoreContext } from "../context.server";
import { PlanLimitError } from "../errors";
import { acquireLease } from "../job-lock.server";
import { lockedReason } from "./deadline";
import { buildPack, decide, draftEvidence } from "./pack.server";
import { latestDraft } from "./records.server";

/**
 * "Prepare response" takes a database claim on the dispute, so a double click,
 * the card and the page at once, or a click racing a bulk job writes one
 * draft, not two. It doesn't share the submit claim: preparing never blocks a
 * submit, and a submit locks the dispute anyway.
 */
export const prepareClaimName = (disputeId: string) => `prepare:${disputeId}`;
export const PREPARE_CLAIM_TTL_MS = 2 * 60 * 1000;
const PREPARE_CLAIM_RENEW_MS = 30 * 1000;
export const PREPARE_BUSY_MESSAGE = "StorePilot is already preparing this response. Wait a moment and reload the page.";

export type PrepareOutcome =
  | { ok: true; message: string; /** False when a draft already existed. */ drafted: boolean }
  | { ok: false; error: string; code: "busy" | "missing" | "locked" | "plan_limit" };

/**
 * Prepares one dispute of ctx.shop. Errors written for the merchant (no order,
 * Shopify didn't return it) and unexpected ones are thrown; the outcomes a
 * caller has to tell apart are returned.
 */
export async function prepareDispute(ctx: StoreContext, id: string): Promise<PrepareOutcome> {
  // Only this store's disputes: another store's id must not take (and so block) the claim.
  if (!(await prisma.dispute.count({ where: { id, shopId: ctx.shop.id } }))) {
    return { ok: false, error: "That dispute doesn't exist in this store.", code: "missing" };
  }
  // Taken before the dispute is read, so a request that waited out another
  // prepare sees its draft.
  const claim = await acquireLease(prepareClaimName(id), { ttlMs: PREPARE_CLAIM_TTL_MS });
  if (!claim) return { ok: false, error: PREPARE_BUSY_MESSAGE, code: "busy" };
  const renew = setInterval(() => {
    claim.extend().catch((error) => console.error(`[prepare] renewing the claim on ${id} failed`, error));
  }, PREPARE_CLAIM_RENEW_MS);
  renew.unref?.();
  try {
    const row = await prisma.dispute.findFirst({
      where: { id, shopId: ctx.shop.id },
      select: { status: true, evidenceSentOn: true, redactedAt: true, evidenceDueBy: true, snapshot: true },
    });
    if (!row) return { ok: false, error: "That dispute doesn't exist in this store.", code: "missing" };
    const locked = lockedReason(row);
    if (locked) return { ok: false, error: locked, code: "locked" };
    // An existing draft is kept as it is, so a second click or a stale card
    // never overwrites edits.
    const existing = await latestDraft(id);
    if (existing) return { ok: true, drafted: false, message: `Response v${existing.version} is ready. Read it, then submit.` };
    if (!row.snapshot) {
      try {
        // Charged once, only if it isn't built yet (buildPack also claims the
        // first build in the database).
        await buildPack(ctx, id);
      } catch (error) {
        if (error instanceof PlanLimitError) return { ok: false, error: error.message, code: "plan_limit" };
        throw error;
      }
    }
    const draft = await draftEvidence(ctx, id);
    return {
      ok: true,
      drafted: true,
      message: `Evidence gathered and response v${draft.version} drafted. Read it, then submit.`,
    };
  } finally {
    clearInterval(renew);
    await claim.release().catch((error) => console.error(`[prepare] releasing the claim on ${id} failed`, error));
  }
}

// ---- Bulk selection ---------------------------------------------------------

const answerable = (row: Parameters<typeof lockedReason>[0], now: Date) => lockedReason(row, now) === null;

/**
 * Open disputes "Prepare all" covers, nearest deadline first: still
 * answerable, linked to an order (no order, no pack), no draft yet, and not
 * marked to accept.
 */
export async function prepareCandidates(ctx: StoreContext, now = new Date()) {
  const rows = await prisma.dispute.findMany({
    where: {
      shopId: ctx.shop.id,
      status: "NEEDS_RESPONSE",
      evidenceSentOn: null,
      redactedAt: null,
      orderId: { not: null },
      drafts: { none: {} },
      OR: [{ decision: null }, { decision: { not: "ACCEPT" } }],
    },
    orderBy: [{ evidenceDueBy: "asc" }, { initiatedAt: "asc" }],
    select: { id: true, status: true, evidenceSentOn: true, redactedAt: true, evidenceDueBy: true, snapshotAt: true },
  });
  return rows.filter((r) => answerable(r, now)).map((r) => ({ id: r.id, packBuilt: r.snapshotAt !== null }));
}

/**
 * Open disputes "Accept small ones" marks: StorePilot recommends accepting,
 * the amount is under the shop's minimum worth fighting (same currency only;
 * the minimum is in the shop's currency), and the merchant hasn't decided.
 */
export async function smallAcceptCandidates(ctx: StoreContext, now = new Date()) {
  const rows = await prisma.dispute.findMany({
    where: {
      shopId: ctx.shop.id,
      status: "NEEDS_RESPONSE",
      evidenceSentOn: null,
      redactedAt: null,
      decision: null,
      recommendation: "ACCEPT",
      currencyCode: ctx.shop.currencyCode,
      amountCents: { lt: ctx.shop.minFightAmountCents },
    },
    orderBy: [{ evidenceDueBy: "asc" }],
    select: { id: true, status: true, evidenceSentOn: true, redactedAt: true, evidenceDueBy: true },
  });
  return rows.filter((r) => answerable(r, now)).map((r) => r.id);
}

/** Marks every small, accept-recommended open dispute as accepted. Local only: nothing goes to Shopify. */
export async function acceptSmallDisputes(ctx: StoreContext): Promise<number> {
  const ids = await smallAcceptCandidates(ctx);
  for (const id of ids) await decide(ctx, id, "ACCEPT");
  return ids.length;
}
