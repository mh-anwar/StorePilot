// Loader/action bodies shared by the embedded app (/app/*) and the demo
// (/demo/*). Route modules only decide where the StoreContext comes from.

import prisma from "../db.server";
import { hasAllReminders, packsRemaining, planFor, PLANS } from "./billing/plans";
import type { StoreContext } from "./context.server";
import {
  buildPack,
  decide,
  draftEvidence,
  recheckSubmission,
  restoreVersion,
  saveEdits,
  saveEvidenceNotes,
  sendToShopify,
  SubmissionCheckRequired,
} from "./disputes/pack.server";
import { FIELD_LABELS, fieldsFromForm, TEXT_FIELDS } from "./disputes/evidence-input";
import { canBuildPack, draftView, latestDraft, packsUsed, parseJson } from "./disputes/records.server";
import { syncDisputes } from "./disputes/sync.server";
import { csvFilename, disputesCsv } from "./disputes/csv";
import { lockedReason } from "./disputes/deadline";
import {
  countDisputes,
  dashboardStats,
  disputeBenchmark,
  disputeDetail,
  exportDisputes,
  firstDisputeToAnswer,
  INBOX_ROW_CAP,
  listDisputes,
  recentActivity,
  submittedResponses,
} from "./disputes/views.server";
import { parseInboxQuery } from "./disputes/inbox-query";
import { aiAvailable } from "./disputes/draft/ai.server";
import { aiTrialFlags } from "./disputes/draft/ai-trial.server";
import { messageOf, PlanLimitError, UserFacingError } from "./errors";
import { emailConfigured, emailFailureText, sendEmail } from "./alerts/email.server";
import { manageLine } from "./alerts/deadlines.server";
import { PRIVACY_EXPORT_DAYS, privacyRequests } from "./gdpr.server";
import { isEmail, shouldAskForReview } from "./onboarding";
import { fetchShop } from "./shopify/api.server";
import { policiesFromShop } from "./shopify/normalize";
import { acquireLease, type Lease } from "./job-lock.server";
import { acceptSmallDisputes, prepareCandidates, prepareDispute, smallAcceptCandidates } from "./disputes/prepare.server";
import { activePrepareDisputeIds, DISPUTE_PREPARE, queuePrepareAll } from "./jobs/dispute-jobs.server";
import { preparesInRequest, runPrepareJobs } from "./jobs/worker.server";

import type { ActionResult } from "./action-result";
export type { ActionResult };

/** Far longer than any store's real policy; stops a pasted novel from going into every pack. */
const MAX_POLICY_CHARS = 100_000;

export async function inboxLoader(ctx: StoreContext, request: Request) {
  const { tab, q } = parseInboxQuery(new URL(request.url).searchParams);
  const [stats, rows, activity, firstDispute, submitted, bulk] = await Promise.all([
    dashboardStats(ctx),
    listDisputes(ctx, tab, q),
    recentActivity(ctx),
    firstDisputeToAnswer(ctx),
    submittedResponses(ctx),
    bulkSummary(ctx),
  ]);
  return {
    shopName: ctx.shop.name ?? ctx.shop.domain,
    tab,
    q,
    stats,
    rows,
    /** Set when the list stopped at INBOX_ROW_CAP: how many the tab holds (null when searching). */
    capped: rows.length >= INBOX_ROW_CAP ? { total: q ? null : await countDisputes(ctx, tab) } : null,
    activity,
    /** The "Answer this one first" card; null when nothing open can still be answered. */
    firstDispute,
    askForReview: shouldAskForReview({
      won: stats.won,
      submitted,
      reviewRequestedAt: ctx.shop.reviewRequestedAt?.toISOString() ?? null,
      isDemo: ctx.isDemo,
    }),
    setup: {
      lastSyncedAt: ctx.shop.lastSyncedAt?.toISOString() ?? null,
      supportEmail: ctx.shop.supportEmail,
      refundPolicy: ctx.shop.refundPolicy,
      shippingPolicy: ctx.shop.shippingPolicy,
      plan: planFor(ctx.shop.plan).key,
      setupDismissedAt: ctx.shop.setupDismissedAt?.toISOString() ?? null,
      firstDispute: firstDispute ? { id: firstDispute.id, orderName: firstDispute.orderName } : null,
      submittedCount: submitted,
      shopEmail: ctx.shop.email,
    },
    bulk,
    /** New disputes arrive with a pack and a draft (Pro with auto-draft on); otherwise one click prepares them. */
    autoDraft: planFor(ctx.shop.plan).autoDraft && ctx.shop.autoDraft,
    isDemo: ctx.isDemo,
  };
}

/** What the inbox's bulk bar offers, and which disputes are being prepared right now. */
async function bulkSummary(ctx: StoreContext) {
  const [candidates, small, preparingIds, used, failed] = await Promise.all([
    prepareCandidates(ctx),
    smallAcceptCandidates(ctx),
    activePrepareDisputeIds(ctx.shop.id),
    packsUsed(ctx.shop.id),
    failedPrepares(ctx),
  ]);
  const preparing = new Set(preparingIds);
  // Counted the way queuePrepareAll chooses: a dispute whose pack is built
  // costs nothing; one without takes a pack, and packs that queued jobs will
  // use are already spoken for.
  const waiting = candidates.filter((c) => !preparing.has(c.id));
  const spoken = preparingIds.length
    ? await prisma.dispute.count({ where: { shopId: ctx.shop.id, id: { in: preparingIds }, snapshotAt: null } })
    : 0;
  let packsLeft = packsRemaining(planFor(ctx.shop.plan), used) - spoken;
  let prepareCount = 0;
  let needUpgrade = 0;
  for (const c of waiting) {
    if (c.packBuilt) prepareCount++;
    else if (packsLeft > 0) {
      packsLeft--;
      prepareCount++;
    } else needUpgrade++;
  }
  return {
    /** Open disputes "Prepare all" would queue now, within the plan's packs. */
    prepareCount,
    /** Open disputes without a response that this month's packs don't cover. */
    needUpgrade,
    /** The plan that would cover them. */
    nextPlan: nextPlanLabel(ctx.shop.plan),
    /** Open, accept-recommended disputes under the shop's minimum worth fighting. */
    acceptSmallCount: small.length,
    minFightAmountCents: ctx.shop.minFightAmountCents,
    currencyCode: ctx.shop.currencyCode,
    /** Disputes with a prepare job waiting or running: their row shows "Preparing…". */
    preparingIds,
    /** Disputes whose last background prepare failed (and still have no draft), with Shopify's or our reason. */
    failed: failed.filter((f) => !preparing.has(f.disputeId)),
  };
}

/**
 * Background prepares ("Prepare all") that gave up in the last 3 days on a
 * dispute that still has no draft and can still be answered. Without this the
 * row's "Preparing…" badge just disappears and the merchant can't tell a
 * failure from a job still to come.
 */
async function failedPrepares(ctx: StoreContext): Promise<Array<{ disputeId: string; reason: string }>> {
  const jobs = await prisma.job.findMany({
    where: {
      shopId: ctx.shop.id,
      kind: DISPUTE_PREPARE,
      status: "failed",
      updatedAt: { gte: new Date(Date.now() - 3 * 24 * 3_600_000) },
    },
    orderBy: { updatedAt: "desc" },
    select: { payload: true, lastError: true },
    take: 200,
  });
  const byDispute = new Map<string, string>();
  for (const j of jobs) {
    const id = parseJson<{ disputeId?: unknown }>(j.payload)?.disputeId;
    if (typeof id === "string" && !byDispute.has(id)) byDispute.set(id, j.lastError ?? "");
  }
  if (!byDispute.size) return [];
  const still = await prisma.dispute.findMany({
    where: { shopId: ctx.shop.id, id: { in: [...byDispute.keys()] }, status: "NEEDS_RESPONSE", evidenceSentOn: null, drafts: { none: {} } },
    select: { id: true },
  });
  return still.map((d) => ({ disputeId: d.id, reason: prepareFailureText(byDispute.get(d.id) ?? "") }));
}

/**
 * A job's lastError in the merchant's words. A permanent failure carries the
 * message written for the merchant (no order, plan limit, deadline passed:
 * see runDisputePrepare); anything else ran out of retries on Shopify errors.
 */
function prepareFailureText(lastError: string): string {
  const permanent = /^PermanentJobError: (.*)$/s.exec(lastError.trim());
  if (permanent && !permanent[1].startsWith("dispute.prepare:")) return permanent[1];
  return "StorePilot couldn't get the order from Shopify. Open the dispute and press Prepare response to try again.";
}

/** The plan to suggest when this one's packs run out. */
function nextPlanLabel(plan: string | null | undefined): string {
  const key = planFor(plan).key;
  return key === "free" ? PLANS.growth.label : PLANS.pro.label;
}

/** CSV of this store's disputes, filtered like the inbox (?tab=…&q=…; default all). */
export async function disputesCsvExport(ctx: StoreContext, request: Request) {
  const params = new URL(request.url).searchParams;
  const { tab, q } = parseInboxQuery(params);
  const rows = await exportDisputes(ctx, params.has("tab") ? tab : "all", q);
  return new Response(disputesCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFilename()}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export async function inboxAction(ctx: StoreContext, request: Request): Promise<ActionResult> {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  try {
    if (intent === "sync") {
      const r = await syncDisputes(ctx);
      return { ok: true, message: `Synced ${r.total} disputes (${r.created} new, ${r.updated} changed).` };
    }
    if (intent === "review_requested") {
      ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { reviewRequestedAt: new Date() } });
      return { ok: true, message: "" };
    }
    if (intent === "use_shop_email") {
      // The setup guide's one-click "Use <owner email>". The address comes from
      // the shop record, never the form, and never replaces one already set.
      const email = (ctx.shop.email ?? "").trim();
      if (ctx.shop.supportEmail?.trim()) return { ok: true, message: "You already have a support email." };
      if (!isEmail(email)) return { ok: false, error: "Your store's email doesn't look usable. Add a support email in Settings." };
      ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { supportEmail: email } });
      return { ok: true, message: `Support email set to ${email}. You can change it in Settings.` };
    }
    if (intent === "prepare_all") {
      const { jobs, leftOut } = await queuePrepareAll(ctx, new Date(), { inRequest: preparesInRequest(ctx) });
      const ran = await runPrepareJobs(ctx, jobs.map((j) => j.id));
      const n = jobs.length;
      if (leftOut && !n) {
        return {
          ok: false,
          code: "plan_limit",
          error: `This month's evidence packs are used up. ${leftOut} need${leftOut === 1 ? "s" : ""} ${nextPlanLabel(ctx.shop.plan)}.`,
        };
      }
      if (leftOut) {
        // Partly done is a success: the ones that fit are being prepared. The
        // bulk bar still offers the upgrade for the rest.
        const what = `${n} response${n === 1 ? "" : "s"}`;
        return {
          ok: true,
          message: `${ran ? `Prepared ${what}` : `Preparing ${what}`}. ${leftOut} more need${leftOut === 1 ? "s" : ""} ${nextPlanLabel(ctx.shop.plan)}: this month's evidence packs ran out.`,
        };
      }
      if (!n) return { ok: true, message: "Every open dispute already has a response or is being prepared." };
      const responses = `${n} response${n === 1 ? "" : "s"}`;
      return {
        ok: true,
        message: ran
          ? `Prepared ${responses}. Open each one to read it, then submit.`
          : `Preparing ${responses}. Each one shows here as soon as it's ready.`,
      };
    }
    if (intent === "accept_small") {
      // A local decision only, like the dispute page's "Accept": nothing goes to
      // Shopify, and the merchant can change their mind until the deadline.
      const n = await acceptSmallDisputes(ctx);
      if (!n) return { ok: true, message: "No small disputes left to accept." };
      return {
        ok: true,
        message: `Marked ${n} small dispute${n === 1 ? "" : "s"} as accepted. Nothing was sent to Shopify; you can change any of them until the deadline.`,
      };
    }
    if (intent === "dismiss_setup" || intent === "show_setup") {
      ctx.shop = await prisma.shop.update({
        where: { id: ctx.shop.id },
        data: { setupDismissedAt: intent === "dismiss_setup" ? new Date() : null },
      });
      return { ok: true, message: intent === "dismiss_setup" ? "Setup guide hidden." : "Setup guide restored." };
    }
    return { ok: false, error: "Unknown action." };
  } catch (error) {
    return { ok: false, error: messageOf(error, { intent, shop: ctx.shop.domain }) };
  }
}

export async function detailLoader(ctx: StoreContext, id: string) {
  const detailP = disputeDetail(ctx, id).catch((error) => {
    // Unknown id, or another store's: a 404, not a 500 and a logged error.
    if (error instanceof UserFacingError) throw new Response("Dispute not found", { status: 404 });
    throw error;
  });
  const plan = planFor(ctx.shop.plan);
  // Nothing below needs the detail except the benchmark's reason, so it all runs at once.
  const [detail, allowance, next, benchmark] = await Promise.all([
    detailP,
    canBuildPack(ctx.shop),
    firstDisputeToAnswer(ctx, id),
    detailP.then((d) => disputeBenchmark(ctx, d.dispute.reason)),
  ]);
  return {
    ...detail,
    // True when building this dispute's first pack would hit the monthly limit.
    outOfPacks: !detail.snapshot && !allowance.ok,
    packsLimit: Number.isFinite(allowance.limit) ? allowance.limit : null,
    /** The open dispute to answer after this one (same order as the inbox card), for the after-submit banner. */
    nextOpenDisputeId: next?.id ?? null,
    nextOpenDisputeOrder: next?.orderName ?? null,
    shopDomain: ctx.shop.domain,
    // Same rule draftEvidence uses: the public demo only drafts with Claude when DEMO_AI=on.
    aiDrafts: plan.aiDrafts && aiAvailable() && (!ctx.isDemo || process.env.DEMO_AI === "on"),
    planAllowsAi: plan.aiDrafts,
    // Free's one free Claude draft: aiTrialAvailable (the next draft would use it), aiTrialUsed.
    ...aiTrialFlags(ctx),
    isDemo: ctx.isDemo,
    /** This shop's record on the dispute's reason, and the cross-store rate when there's enough data (Benchmark.tsx). */
    benchmark,
  };
}

/**
 * Every intent the dispute page can send, and whether a locked dispute
 * (submitted, closed, past its deadline, or erased: see lockedReason) refuses
 * it. Spelled out per intent so a new one has to choose; anything not listed
 * is an unknown action. "build" is also the page's "Refresh evidence" button,
 * which keeps working while the dispute is open.
 */
const DETAIL_INTENTS: Record<string, { refusedWhenLocked: boolean }> = {
  build: { refusedWhenLocked: true },
  // Build the pack if needed and write the first draft, in one click (inbox card).
  prepare: { refusedWhenLocked: true },
  draft: { refusedWhenLocked: true },
  save: { refusedWhenLocked: true },
  save_shopify: { refusedWhenLocked: true },
  submit: { refusedWhenLocked: true },
  check_submission: { refusedWhenLocked: true },
  accept: { refusedWhenLocked: true },
  fight: { refusedWhenLocked: true },
  undecide: { refusedWhenLocked: true },
  save_notes: { refusedWhenLocked: true },
  // Bring an earlier version of the letter back as the newest.
  restore: { refusedWhenLocked: true },
};

/**
 * Shopify writes and their status checks share a claim, so a status check
 * cannot race the original submission. Two tabs would
 * otherwise both pass the "not submitted yet" check and send evidence twice,
 * so these take a database claim on the dispute first: a JobLock lease named
 * `submit:<disputeId>`. It lives in the database rather than in memory because
 * a deploy can briefly run two instances (see job-lock.server.ts), and a
 * double Submit can land on both. The claim is taken before the dispute is
 * read, so a request that waited out a successful submit sees evidenceSentOn
 * and is refused as locked.
 *
 * The lease is short and renewed while the Shopify call runs; a crashed holder
 * stops renewing and the claim expires on its own. Pack builds don't need it:
 * buildPack claims the first build in the database (snapshotAt), so racing
 * builds count one pack whichever path they come from, including a Pro
 * auto-draft.
 */
export const SUBMIT_CLAIM_TTL_MS = 2 * 60 * 1000;
const SUBMIT_CLAIM_RENEW_MS = 30 * 1000;
export const submitClaimName = (disputeId: string) => `submit:${disputeId}`;
const BUSY_MESSAGE = "StorePilot is still sending this dispute to Shopify. Wait a moment and reload the page.";
const SERIALIZED_INTENTS = new Set(["submit", "save_shopify", "check_submission"]);
const SUBMISSION_VERIFIED =
  "Shopify confirms evidence was submitted. StorePilot couldn't verify which version was sent. Check the dispute in Shopify admin.";
/**
 * "Prepare response" takes its own claim, `prepare:<id>` (see
 * disputes/prepare.server.ts, shared with the inbox's bulk "Prepare all" jobs).
 */
export { prepareClaimName } from "./disputes/prepare.server";

/**
 * The editor stops typing at 2,000-4,500 characters, but drafts quoting a long
 * policy can run past that, so this is only a ceiling against hand-made
 * requests (every save stores a new version).
 */
const MAX_FIELD_CHARS = 20_000;

export async function detailAction(ctx: StoreContext, id: string, request: Request): Promise<ActionResult> {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const rule = Object.hasOwn(DETAIL_INTENTS, intent) ? DETAIL_INTENTS[intent] : null;
  if (!rule) return { ok: false, error: "Unknown action." };
  let claim: Lease | null = null;
  let renew: ReturnType<typeof setInterval> | null = null;
  try {
    if (intent === "prepare") {
      // Takes its own claim and checks the dispute (shop, locked) itself.
      const r = await prepareDispute(ctx, id);
      if (r.ok) return { ok: true, message: r.message };
      return r.code === "plan_limit" ? { ok: false, error: r.error, code: "plan_limit" } : { ok: false, error: r.error };
    }
    if (SERIALIZED_INTENTS.has(intent)) {
      // Another store's dispute id must not take (and so block) this dispute's claim.
      if (!(await prisma.dispute.count({ where: { id, shopId: ctx.shop.id } }))) {
        return { ok: false, error: "That dispute doesn't exist in this store." };
      }
      claim = await acquireLease(submitClaimName(id), { ttlMs: SUBMIT_CLAIM_TTL_MS });
      if (!claim) return { ok: false, error: BUSY_MESSAGE };
      const held = claim;
      renew = setInterval(() => {
        held.extend().catch((error) => console.error(`[submit] renewing the claim on ${id} failed`, error));
      }, SUBMIT_CLAIM_RENEW_MS);
      renew.unref?.();
    }
    const row = await prisma.dispute.findFirst({
      where: { id, shopId: ctx.shop.id },
      select: { status: true, evidenceSentOn: true, redactedAt: true, evidenceDueBy: true },
    });
    if (!row) return { ok: false, error: "That dispute doesn't exist in this store." };
    if (rule.refusedWhenLocked) {
      const locked = lockedReason(row);
      if (locked) return { ok: false, error: locked };
    }
    return await runDetailIntent(ctx, id, intent, form);
  } catch (error) {
    return { ok: false, error: messageOf(error, { intent, shop: ctx.shop.domain, disputeId: id }) };
  } finally {
    if (renew) clearInterval(renew);
    if (claim) await claim.release().catch((error) => console.error(`[submit] releasing the claim on ${id} failed`, error));
  }
}

async function runDetailIntent(ctx: StoreContext, id: string, intent: string, form: FormData): Promise<ActionResult> {
  try {
    switch (intent) {
      case "build": {
        try {
          const { assessment } = await buildPack(ctx, id);
          return { ok: true, message: `Evidence pack built: ${assessment.score}/100.` };
        } catch (error) {
          if (error instanceof PlanLimitError) return { ok: false, error: error.message, code: "plan_limit" };
          throw error;
        }
      }
      case "draft": {
        try {
          const draft = await draftEvidence(ctx, id);
          if (draft.aiFallback) return { ok: true, message: `Draft v${draft.version} ready. ${draft.aiFallback}` };
          return { ok: true, message: `Draft v${draft.version} ready (${draft.source === "AI" ? "written by Claude" : "template"}).` };
        } catch (error) {
          // Drafting builds the pack first when there is none, which can hit the plan limit.
          if (error instanceof PlanLimitError) return { ok: false, error: error.message, code: "plan_limit" };
          throw error;
        }
      }
      case "check_submission":
        await recheckSubmission(ctx, id);
        return { ok: true, message: SUBMISSION_VERIFIED };
      case "save":
      case "save_shopify":
      case "submit": {
        const current = await latestDraft(id);
        const base = current ? draftView(current).fields : {};
        // Check the raw form: fieldsFromForm clips to the editor limits, which would
        // silently accept a hand-made 1 MB post.
        const tooLong = TEXT_FIELDS.find((k) => String(form.get(k) ?? "").length > MAX_FIELD_CHARS);
        if (tooLong) {
          return { ok: false, error: `${FIELD_LABELS[tooLong]} is too long (over ${MAX_FIELD_CHARS.toLocaleString("en-US")} characters).` };
        }
        const fields = fieldsFromForm(form, base);
        if (intent === "save") {
          const draft = await saveEdits(ctx, id, fields);
          return { ok: true, message: `Saved as v${draft.version}.` };
        }
        const result = await sendToShopify(ctx, id, fields, { submit: intent === "submit" });
        if (result.version === null) return { ok: true, message: SUBMISSION_VERIFIED };
        return {
          ok: true,
          message: result.submitted
            ? `Response v${result.version} submitted. The bank usually decides within 60-75 days.`
            : `Response v${result.version} saved to the dispute in Shopify. It has not been sent to the bank yet.`,
        };
      }
      case "restore": {
        const { draft, restoredFrom } = await restoreVersion(ctx, id, String(form.get("draftId") ?? ""));
        return {
          ok: true,
          message: draft.version === restoredFrom ? `v${restoredFrom} is already the current version.` : `v${restoredFrom} restored as v${draft.version}.`,
        };
      }
      case "save_notes": {
        const { changed } = await saveEvidenceNotes(ctx, id, String(form.get("evidenceNotes") ?? ""));
        if (!changed) return { ok: true, message: "Notes unchanged." };
        const latest = await latestDraft(id);
        return {
          ok: true,
          message: !latest
            ? "Notes saved. They'll be part of the response when you draft it."
            : latest.source === "MERCHANT"
              ? "Notes saved. Add them to your letter, or redraft to have them written in (your edited letter stays under Versions, where you can restore it)."
              : "Notes saved. Redraft the response to add them to it.",
        };
      }
      case "accept":
        await decide(ctx, id, "ACCEPT");
        return { ok: true, message: "Marked as accepted." };
      case "fight":
        await decide(ctx, id, "FIGHT");
        return { ok: true, message: "Marked to fight." };
      case "undecide":
        await decide(ctx, id, null);
        return { ok: true, message: "Decision cleared." };
      default:
        return { ok: false, error: "Unknown action." };
    }
  } catch (error) {
    if (error instanceof SubmissionCheckRequired) return { ok: false, error: error.message, code: "check_submission" };
    return { ok: false, error: messageOf(error, { intent, shop: ctx.shop.domain, disputeId: id }) };
  }
}

export async function settingsLoader(ctx: StoreContext) {
  return {
    shop: {
      domain: ctx.shop.domain,
      name: ctx.shop.name,
      supportEmail: ctx.shop.supportEmail ?? "",
      refundPolicy: ctx.shop.refundPolicy ?? "",
      shippingPolicy: ctx.shop.shippingPolicy ?? "",
      autoDraft: ctx.shop.autoDraft,
      minFightAmount: ctx.shop.minFightAmountCents / 100,
      deadlineAlerts: ctx.shop.deadlineAlerts,
      monthlySummary: ctx.shop.monthlySummary,
      alertEmail: ctx.shop.alertEmail ?? "",
      ownerEmail: ctx.shop.email ?? "",
      currencyCode: ctx.shop.currencyCode,
      lastSyncedAt: ctx.shop.lastSyncedAt?.toISOString() ?? null,
    },
    plan: planFor(ctx.shop.plan).key,
    // Free: arrival + last-day emails only; Growth and Pro: every reminder.
    planAllReminders: hasAllReminders(planFor(ctx.shop.plan)),
    emailConfigured: emailConfigured(),
    aiConfigured: aiAvailable(),
    aiTrial: (({ aiTrialAvailable, aiTrialUsed }) => ({ available: aiTrialAvailable, used: aiTrialUsed }))(aiTrialFlags(ctx)),
    privacy: await privacyRequests(ctx.shop.domain),
    privacyExportDays: PRIVACY_EXPORT_DAYS,
    isDemo: ctx.isDemo,
  };
}

/** reload_policies answers with the store's published policies for the form; nothing is saved until Save. */
export type SettingsActionResult =
  | ActionResult
  | { ok: true; message: string; policies: { refundPolicy: string; shippingPolicy: string } };

export async function settingsAction(ctx: StoreContext, request: Request): Promise<SettingsActionResult> {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "save");
  try {
    if (intent === "test_email") {
      // The public demo lets anyone type an address, so it must never send real
      // mail. SettingsView also hides the button there; this covers a hand-made request.
      if (ctx.isDemo) return { ok: false, error: "The demo doesn't send email. In your store this sends a test to your alert address." };
      if (!emailConfigured()) return { ok: false, error: "Emails are temporarily unavailable, so the test can't be sent right now." };
      // The form sends what's in "Send emails to" right now, saved or not: that's the
      // address the merchant wants to check. Empty means the store's email, as on save.
      const typed = form.has("alertEmail") ? String(form.get("alertEmail") ?? "").trim() : null;
      if (typed && !isEmail(typed)) return { ok: false, error: "That address doesn't look like an email address." };
      const to = (typed === null ? (ctx.shop.alertEmail ?? ctx.shop.email) : typed || ctx.shop.email)?.trim() ?? "";
      if (!to) return { ok: false, error: "Add an address under \"Send emails to\" first." };
      const sent = await sendEmail({
        to,
        subject: "StorePilot test email",
        text: [
          `This is a test from StorePilot for ${ctx.shop.name ?? ctx.shop.domain}. Deadline alerts and monthly summaries will arrive at this address.`,
          "",
          manageLine(ctx.shop.domain),
        ].join("\n"),
      });
      if (sent.sent) return { ok: true, message: `Test email sent to ${to}. If it isn't in your inbox in a few minutes, check spam.` };
      // The provider's own text goes to the log, not the banner.
      console.warn(`[test_email] ${ctx.shop.domain}: ${sent.reason}`);
      return { ok: false, error: `The test email couldn't be sent: ${emailFailureText(sent)}.` };
    }
    if (intent === "reload_policies") {
      // Read the store first and write nothing: if Shopify fails, the saved policies
      // are untouched, and on success the merchant sees the text in the form (next to
      // their other unsaved edits) and decides whether to save it.
      const published = policiesFromShop(await fetchShop(ctx.admin));
      return {
        ok: true,
        message: "Loaded your store's published policies into the form. Press Save to use them in responses.",
        policies: { refundPolicy: published.refund ?? "", shippingPolicy: published.shipping ?? "" },
      };
    }
    // Anything else would fall through to a save of an empty form and wipe the settings.
    if (intent !== "save") return { ok: false, error: "Unknown action." };
    const min = Number(form.get("minFightAmount") ?? 0);
    const email = String(form.get("supportEmail") ?? "").trim();
    if (email && !isEmail(email)) {
      return { ok: false, error: "Support email doesn't look like an email address." };
    }
    const alertEmail = String(form.get("alertEmail") ?? "").trim();
    if (alertEmail && !isEmail(alertEmail)) {
      return { ok: false, error: "Alert email doesn't look like an email address." };
    }
    if (!Number.isFinite(min) || min < 0 || min > 100000) {
      return { ok: false, error: "Minimum amount must be between 0 and 100,000." };
    }
    for (const [key, label] of [["refundPolicy", "Refund policy"], ["shippingPolicy", "Shipping policy"]] as const) {
      if (String(form.get(key) ?? "").length > MAX_POLICY_CHARS) {
        return { ok: false, error: `${label} is too long (over ${MAX_POLICY_CHARS.toLocaleString("en-US")} characters).` };
      }
    }
    await prisma.shop.update({
      where: { id: ctx.shop.id },
      data: {
        supportEmail: email || null,
        refundPolicy: String(form.get("refundPolicy") ?? "").trim() || null,
        shippingPolicy: String(form.get("shippingPolicy") ?? "").trim() || null,
        autoDraft: form.get("autoDraft") === "on" || form.get("autoDraft") === "true",
        minFightAmountCents: Math.round(min * 100),
        // Older clients don't send these fields; leave the stored values alone then.
        ...(form.has("deadlineAlerts")
          ? { deadlineAlerts: form.get("deadlineAlerts") === "on" || form.get("deadlineAlerts") === "true" }
          : {}),
        ...(form.has("alertEmail") ? { alertEmail: alertEmail || null } : {}),
        ...(form.has("monthlySummary")
          ? { monthlySummary: form.get("monthlySummary") === "on" || form.get("monthlySummary") === "true" }
          : {}),
      },
    });
    return { ok: true, message: "Settings saved." };
  } catch (error) {
    return { ok: false, error: messageOf(error, { intent, shop: ctx.shop.domain }) };
  }
}

/** JSON export for a customers/data_request, for the merchant to pass on. */
export async function privacyExport(ctx: StoreContext, requestId: string) {
  const row = await prisma.gdprRequest.findFirst({
    where: { id: requestId, shopDomain: ctx.shop.domain, topic: "customers/data_request" },
  });
  if (!row) return new Response("Not found", { status: 404 });
  // Purged after PRIVACY_EXPORT_DAYS: the row stays, the export is gone.
  if (row.status === "expired") return new Response("Export removed", { status: 410 });
  return new Response(row.result ?? "{}", {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="storepilot-data-request-${row.id}.json"`,
    },
  });
}
