// The dispute loop: build the evidence pack, draft the response, let the
// merchant edit it, save it to Shopify, and submit it when they say so.

import type { Dispute } from "@prisma/client";
import prisma from "../../db.server";
import { planFor } from "../billing/plans";
import { logActivity, type StoreContext } from "../context.server";
import { UserFacingError } from "../errors";
import {
  fetchDispute,
  fetchOrder,
  fetchOrderExtras,
  fetchShop,
  updateDisputeEvidence,
  type EvidenceUpdateResult,
} from "../shopify/api.server";
import { normalizeOrder, policiesFromShop } from "../shopify/normalize";
import { aiAvailable, aiFallbackNote, draftWithClaude, modelForPlan, type AiSkipReason } from "./draft/ai.server";
import { claimAiTrial, returnAiTrial } from "./draft/ai-trial.server";
import { draftFromTemplate, NOTES_LIMIT, templateNotes, type DraftContext } from "./draft/template";
import { lockedReason } from "./deadline";
import { assess, formatMoney } from "./evidence";
import { evidenceUpdateInput } from "./evidence-input";
import {
  assessmentOf,
  claimFirstPack,
  createDraft,
  latestDraft,
  releaseFirstPack,
  rowToRemote,
  snapshotOf,
} from "./records.server";
import type { EvidenceFields, OrderSnapshot } from "./types";

function label(row: Dispute) {
  return row.orderName ?? "Dispute";
}

async function getDispute(ctx: StoreContext, disputeId: string): Promise<Dispute> {
  const row = await prisma.dispute.findFirst({ where: { id: disputeId, shopId: ctx.shop.id } });
  if (!row) throw new UserFacingError("That dispute doesn't exist in this store.");
  return row;
}

const ERASED_MESSAGE = "The customer's data on this dispute was erased at their request.";

/** Every write goes through here: a dispute whose customer data was erased stays read-only. */
async function getWritableDispute(ctx: StoreContext, disputeId: string): Promise<Dispute> {
  const row = await getDispute(ctx, disputeId);
  if (row.redactedAt) throw new UserFacingError(ERASED_MESSAGE);
  return row;
}

function policiesFor(ctx: StoreContext, fromStore: OrderSnapshot["policies"] | undefined) {
  return {
    refund: ctx.shop.refundPolicy ?? fromStore?.refund ?? null,
    shipping: ctx.shop.shippingPolicy ?? fromStore?.shipping ?? null,
    terms: fromStore?.terms ?? null,
  };
}

/**
 * Pulls the order and everything around it, scores it for the dispute's
 * reason code and stores both on the dispute. The first pack for a dispute
 * counts against the monthly allowance; rebuilding it is free.
 */
export async function buildPack(ctx: StoreContext, disputeId: string) {
  const row = await getDispute(ctx, disputeId);
  if (!row.orderId) throw new UserFacingError("Shopify didn't link this dispute to an order, so there's nothing to build a pack from.");
  if (row.redactedAt) throw new UserFacingError(ERASED_MESSAGE);

  // The first pack for a dispute is charged up front, in the same transaction
  // that claims the dispute, so racing first builds (a double click, a Pro
  // auto-draft, or builds on two disputes with one pack left) can't overspend
  // the allowance. A build that then fails gives the pack back.
  const firstBuild = !row.snapshotAt;
  const claimedAt = new Date();
  const { charged } = firstBuild ? await claimFirstPack(ctx.shop, row.id, claimedAt) : { charged: false };

  let snapshot: OrderSnapshot;
  let assessment: ReturnType<typeof assess>;
  try {
    const rawOrder = await fetchOrder(ctx.admin, row.orderId);
    if (!rawOrder) {
      throw new UserFacingError(
        `Shopify didn't return order ${row.orderName ?? row.orderId}. Orders older than 60 days need the read_all_orders scope (see docs/INSTALL.md).`,
      );
    }
    let storePolicies: OrderSnapshot["policies"] | undefined;
    const [shopResult, extras] = await Promise.all([
      fetchShop(ctx.admin).then(
        (shop) => ({ ok: true as const, shop }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      fetchOrderExtras(ctx.admin, row.orderId),
    ]);
    if (shopResult.ok) storePolicies = policiesFromShop(shopResult.shop);
    else console.warn("[pack] could not read store policies", shopResult.error);
    snapshot = normalizeOrder(rawOrder, policiesFor(ctx, storePolicies), extras);
    assessment = assess(rowToRemote(row), snapshot, {
      minFightAmountCents: ctx.shop.minFightAmountCents,
      shopCurrencyCode: ctx.shop.currencyCode,
      merchantNotes: row.evidenceNotes,
    });
  } catch (error) {
    if (charged) await releaseFirstPack(ctx.shop.id, row.id, claimedAt);
    throw error;
  }

  // A customers/redact can land while Shopify is being read. The write is
  // conditional on the dispute still not being erased, so the pack never
  // brings the customer's data back.
  const written = await prisma.dispute.updateMany({
    where: { id: row.id, redactedAt: null },
    data: {
      snapshot: JSON.stringify(snapshot),
      snapshotAt: new Date(),
      score: assessment.score,
      recommendation: assessment.recommendation,
      assessment: JSON.stringify(assessment),
      customerId: snapshot.customer?.id ?? null,
      orderName: row.orderName || snapshot.orderName,
    },
  });
  if (written.count === 0) {
    if (charged) await releaseFirstPack(ctx.shop.id, row.id, claimedAt);
    throw new UserFacingError(ERASED_MESSAGE);
  }
  const updated = await prisma.dispute.findUniqueOrThrow({ where: { id: row.id } });
  await logActivity(
    ctx.shop.id,
    "pack_built",
    `${label(updated)}: evidence pack ${firstBuild ? "built" : "rebuilt"}, ${assessment.score}/100, recommend ${assessment.recommendation === "REVIEW" ? "a closer look" : assessment.recommendation.toLowerCase()}.`,
    { disputeId: row.id, actor: ctx.actor },
  );
  return { dispute: updated, snapshot, assessment };
}

const AI_SKIP_LOG: Record<AiSkipReason, string> = {
  timeout: "Claude didn't answer in time",
  rate_limited: "Claude was busy",
  rejected: "Claude's draft didn't pass the fact checks",
  unavailable: "Claude drafting was unavailable",
};

/** Writes a new draft version. Claude when the plan (or Free's one free AI draft) and an API key allow it, otherwise the template. */
export async function draftEvidence(ctx: StoreContext, disputeId: string) {
  let row = await getWritableDispute(ctx, disputeId);
  if (!row.snapshot) row = (await buildPack(ctx, disputeId)).dispute;
  const snapshot = snapshotOf(row);
  const assessment = assessmentOf(row);
  if (!snapshot || !assessment) throw new UserFacingError("Build the evidence pack first.");

  const draftCtx: DraftContext = {
    dispute: rowToRemote(row),
    snapshot,
    assessment,
    shopName: ctx.shop.name ?? ctx.shop.domain,
    supportEmail: ctx.shop.supportEmail,
    merchantNotes: row.evidenceNotes,
  };
  const plan = planFor(ctx.shop.plan);
  // The public demo never spends the operator's Anthropic credits unless asked to.
  const aiAllowed = plan.aiDrafts && (!ctx.isDemo || process.env.DEMO_AI === "on");
  // Free: the store's one free Claude draft (Growth's model), claimed before the call so two drafts can't both use it.
  const trial = plan.aiDrafts ? null : await claimAiTrial(ctx);
  const model = aiAllowed ? modelForPlan(plan.key) : trial ? modelForPlan("growth") : null;
  let draft;
  // Why Claude didn't write it when it should have; told to the merchant on the draft.
  let aiSkipped: AiSkipReason | null = null;
  /** The merchant-facing line for that (also the template draft's first note). */
  let aiFallback: string | null = null;
  try {
    if (model && aiAvailable()) {
      const ai = await draftWithClaude(draftCtx, model, { onSkip: (reason) => (aiSkipped = reason) });
      if (ai) {
        draft = await createDraft(row.id, "AI", ai.fields, { model: ai.model, notes: ai.merchantNotes });
      }
    } else if (model) {
      aiSkipped = "unavailable";
    }
  } finally {
    // Claude didn't write it (failed, timed out, rejected): the template does, and the trial is kept.
    if (trial && !draft) await returnAiTrial(ctx, trial);
  }
  if (!draft) {
    aiFallback = aiSkipped ? aiFallbackNote(aiSkipped, Boolean(trial)) : null;
    draft = await createDraft(row.id, "TEMPLATE", draftFromTemplate(draftCtx), {
      notes: [...(aiFallback ? [aiFallback] : []), ...templateNotes(draftCtx)],
    });
  }
  await dropIfErased(row.id, draft.id);
  await logActivity(
    ctx.shop.id,
    "drafted",
    draft.source === "AI"
      ? `${label(row)}: Claude drafted response v${draft.version} (${draft.model}).`
      : `${label(row)}: response v${draft.version} drafted from the template${aiSkipped ? ` (${AI_SKIP_LOG[aiSkipped]})` : ""}.`,
    { disputeId: row.id, actor: ctx.actor },
  );
  return Object.assign(draft, { aiFallback });
}

/**
 * Stores the merchant's own evidence notes (customer emails, calls, anything
 * Shopify can't see) and rescores the pack with them. Free: no Shopify call,
 * no pack charge. The notes reach the bank through the next draft.
 */
export async function saveEvidenceNotes(ctx: StoreContext, disputeId: string, text: string) {
  const row = await getWritableDispute(ctx, disputeId);
  const locked = lockedReason(row);
  if (locked) throw new UserFacingError(locked);
  const notes = text.replace(/\r\n/g, "\n").trim();
  if (notes.length > NOTES_LIMIT) {
    throw new UserFacingError(`Notes can be up to ${NOTES_LIMIT} characters; these are ${notes.length}.`);
  }
  const value = notes || null;
  if (value === (row.evidenceNotes ?? null)) return { dispute: row, changed: false };

  const snapshot = snapshotOf(row);
  const rescored = snapshot
    ? assess(rowToRemote(row), snapshot, {
        minFightAmountCents: ctx.shop.minFightAmountCents,
        shopCurrencyCode: ctx.shop.currencyCode,
        merchantNotes: value,
      })
    : null;
  const written = await prisma.dispute.updateMany({
    where: { id: row.id, redactedAt: null },
    data: {
      evidenceNotes: value,
      ...(rescored
        ? { score: rescored.score, recommendation: rescored.recommendation, assessment: JSON.stringify(rescored) }
        : {}),
    },
  });
  if (written.count === 0) throw new UserFacingError(ERASED_MESSAGE);
  const updated = await prisma.dispute.findUniqueOrThrow({ where: { id: row.id } });
  await logActivity(
    ctx.shop.id,
    "edited",
    `${label(row)}: evidence notes ${value ? (row.evidenceNotes ? "updated" : "added") : "removed"}.`,
    { disputeId: row.id, actor: ctx.actor },
  );
  return { dispute: updated, changed: true };
}

/**
 * Drafting with Claude takes a while, and a customers/redact can land in the
 * meantime. If it did, the draft just written is deleted again. (A redact that
 * lands after this check scrubs every draft of the dispute itself.)
 */
async function dropIfErased(disputeId: string, draftId: string) {
  const now = await prisma.dispute.findUnique({ where: { id: disputeId }, select: { redactedAt: true } });
  if (now && !now.redactedAt) return;
  await prisma.evidenceDraft.deleteMany({ where: { id: draftId } });
  throw new UserFacingError(ERASED_MESSAGE);
}

function sameFields(a: EvidenceFields, b: EvidenceFields) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Saves the merchant's edits as a new version if anything changed. */
export async function saveEdits(ctx: StoreContext, disputeId: string, fields: EvidenceFields) {
  const row = await getWritableDispute(ctx, disputeId);
  const current = await latestDraft(row.id);
  const currentFields = current ? (JSON.parse(current.fields) as EvidenceFields & { _notes?: string[] }) : {};
  const { _notes, ...withoutNotes } = currentFields;
  if (current && sameFields(withoutNotes, fields)) return current;
  const draft = await createDraft(row.id, "MERCHANT", fields, { notes: _notes });
  await dropIfErased(row.id, draft.id);
  await logActivity(ctx.shop.id, "edited", `${label(row)}: response edited (v${draft.version}).`, { disputeId: row.id, actor: ctx.actor });
  return draft;
}

/**
 * Brings back an earlier version of the letter as the newest one (a new
 * "edited by you" version, so nothing in between is lost either).
 */
export async function restoreVersion(ctx: StoreContext, disputeId: string, draftId: string) {
  const row = await getWritableDispute(ctx, disputeId);
  const from = await prisma.evidenceDraft.findFirst({ where: { id: draftId, disputeId: row.id } });
  if (!from) throw new UserFacingError("That version of the response isn't there any more.");
  const stored = JSON.parse(from.fields) as EvidenceFields & { _notes?: string[] };
  const { _notes, ...fields } = stored;
  const current = await latestDraft(row.id);
  if (current?.id === from.id) return { draft: current, restoredFrom: from.version };
  const draft = await createDraft(row.id, "MERCHANT", fields, { notes: _notes });
  await dropIfErased(row.id, draft.id);
  await logActivity(ctx.shop.id, "edited", `${label(row)}: response v${from.version} restored as v${draft.version}.`, {
    disputeId: row.id,
    actor: ctx.actor,
  });
  return { draft, restoredFrom: from.version };
}

/**
 * Whether Shopify already has evidence submitted for this dispute. Used when a
 * submit's outcome is unknown; a failed re-read counts as "no" so the merchant
 * sees the original error and can check in Shopify admin.
 */
async function alreadySubmittedInShopify(ctx: StoreContext, row: Dispute): Promise<boolean> {
  try {
    const remote = await fetchDispute(ctx.admin, row.shopifyId);
    return Boolean(remote?.evidenceSentOn);
  } catch (error) {
    console.warn(`[submit] could not re-read ${row.shopifyId} after an unclear submit`, error);
    return false;
  }
}

/** Marks the draft and the dispute as submitted, once Shopify has confirmed it. */
async function recordSubmitted(
  ctx: StoreContext,
  row: Dispute,
  draft: { id: string; version: number },
  note?: string,
): Promise<SendResult> {
  const now = new Date();
  await prisma.evidenceDraft.update({ where: { id: draft.id }, data: { savedToShopifyAt: now, submittedAt: now } });
  await prisma.dispute.update({
    where: { id: row.id },
    data: { evidenceSentOn: now, status: "UNDER_REVIEW", decision: "FIGHT" },
  });
  await logActivity(
    ctx.shop.id,
    "submitted",
    `${label(row)}: response v${draft.version} submitted to the bank for ${formatMoney(row.amountCents, row.currencyCode)}` +
      (note ? ` (${note}).` : "."),
    { disputeId: row.id, actor: ctx.actor },
  );
  return { submitted: true, version: draft.version };
}

export interface SendResult {
  submitted: boolean;
  version: number;
}

/**
 * Sends the latest draft to Shopify. `submit: false` only stores it on the
 * dispute (the merchant can still change it in Shopify admin); `submit: true`
 * sends it to the bank, which cannot be undone.
 */
export async function sendToShopify(
  ctx: StoreContext,
  disputeId: string,
  fields: EvidenceFields,
  opts: { submit: boolean },
): Promise<SendResult> {
  const row = await getWritableDispute(ctx, disputeId);
  if (!row.evidenceId) throw new UserFacingError("Shopify hasn't opened an evidence form for this dispute yet. Sync and try again.");
  const locked = lockedReason(row);
  if (locked) throw new UserFacingError(locked);
  if (opts.submit && !fields.uncategorizedText?.trim()) {
    throw new UserFacingError("Write a rebuttal letter before submitting.");
  }

  const draft = await saveEdits(ctx, disputeId, fields);
  let result: EvidenceUpdateResult;
  try {
    result = await updateDisputeEvidence(ctx.admin, row.evidenceId, evidenceUpdateInput(fields, opts.submit));
  } catch (error) {
    // The request may have reached Shopify even though the answer never came
    // back (timeout, dropped connection). Ask Shopify before reporting a failure.
    if (opts.submit && (await alreadySubmittedInShopify(ctx, row))) {
      return recordSubmitted(ctx, row, draft, "Shopify's reply was lost; a re-check showed it was submitted");
    }
    throw error;
  }
  if (result.errors.length && opts.submit && (await alreadySubmittedInShopify(ctx, row))) {
    // "Already submitted": an earlier attempt went through but we never heard back.
    return recordSubmitted(ctx, row, draft, "Shopify already had evidence submitted for this dispute");
  }
  if (result.errors.length) {
    await logActivity(ctx.shop.id, "error", `Shopify rejected the evidence: ${result.errors.join("; ")}`, {
      disputeId: row.id,
      actor: ctx.actor,
    });
    throw new UserFacingError(`Shopify rejected the evidence: ${result.errors.join("; ")}`);
  }
  if (opts.submit && !result.submitted) {
    // Saved, but Shopify didn't confirm the submission: don't mark it as sent.
    await prisma.evidenceDraft.update({ where: { id: draft.id }, data: { savedToShopifyAt: new Date() } });
    throw new UserFacingError(
      "Shopify saved the evidence but didn't confirm it was submitted. Check the dispute in your Shopify admin before trying again.",
    );
  }

  if (opts.submit) return recordSubmitted(ctx, row, draft);
  await prisma.evidenceDraft.update({ where: { id: draft.id }, data: { savedToShopifyAt: new Date() } });
  await logActivity(ctx.shop.id, "saved", `${label(row)}: response v${draft.version} saved to Shopify (not submitted).`, {
    disputeId: row.id,
    actor: ctx.actor,
  });
  return { submitted: false, version: draft.version };
}

/**
 * Accepting means not contesting: Shopify closes the dispute as lost when the
 * deadline passes without evidence. We record the decision so the inbox stops
 * nagging, and it can be reversed until the deadline.
 */
export async function decide(ctx: StoreContext, disputeId: string, decision: "FIGHT" | "ACCEPT" | null) {
  const row = await getWritableDispute(ctx, disputeId);
  if (row.evidenceSentOn) throw new UserFacingError("Evidence was already submitted for this dispute.");
  await prisma.dispute.update({ where: { id: row.id }, data: { decision } });
  await logActivity(
    ctx.shop.id,
    "decided",
    `${label(row)}: ` +
    (decision === "ACCEPT"
      ? "marked as accepted: StorePilot won't respond, and the dispute will close when the deadline passes."
      : decision === "FIGHT"
        ? "marked to fight."
        : "decision cleared."),
    { disputeId: row.id, actor: ctx.actor },
  );
}
