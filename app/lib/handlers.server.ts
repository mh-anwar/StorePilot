// Loader/action bodies shared by the embedded app (/app/*) and the demo
// (/demo/*). Route modules only decide where the StoreContext comes from.

import prisma from "../db.server";
import { planFor } from "./billing/plans";
import type { StoreContext } from "./context.server";
import { buildPack, decide, draftEvidence, saveEdits, saveEvidenceNotes, sendToShopify } from "./disputes/pack.server";
import { FIELD_LABELS, fieldsFromForm, TEXT_FIELDS } from "./disputes/evidence-input";
import { canBuildPack, draftView, latestDraft } from "./disputes/records.server";
import { syncDisputes } from "./disputes/sync.server";
import { csvFilename, disputesCsv } from "./disputes/csv";
import { lockedReason } from "./disputes/deadline";
import { dashboardStats, disputeDetail, exportDisputes, listDisputes, recentActivity } from "./disputes/views.server";
import { parseInboxQuery } from "./disputes/inbox-query";
import { aiAvailable } from "./disputes/draft/ai.server";
import { messageOf, PlanLimitError, UserFacingError } from "./errors";
import { emailConfigured, sendEmail } from "./alerts/email.server";
import { privacyRequests } from "./gdpr.server";
import { shouldAskForReview } from "./onboarding";
import { refreshShopDetails } from "./shop.server";
import { acquireLease, type Lease } from "./job-lock.server";

import type { ActionResult } from "./action-result";
export type { ActionResult };

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);
/** Far longer than any store's real policy; stops a pasted novel from going into every pack. */
const MAX_POLICY_CHARS = 100_000;

export async function inboxLoader(ctx: StoreContext, request: Request) {
  const { tab, q } = parseInboxQuery(new URL(request.url).searchParams);
  const [stats, rows, activity] = await Promise.all([
    dashboardStats(ctx),
    listDisputes(ctx, tab, q),
    recentActivity(ctx),
  ]);
  return {
    shopName: ctx.shop.name ?? ctx.shop.domain,
    tab,
    q,
    stats,
    rows,
    activity,
    askForReview: shouldAskForReview({
      won: stats.won,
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
    },
    isDemo: ctx.isDemo,
  };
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
    if (intent === "dismiss_setup" || intent === "show_setup") {
      ctx.shop = await prisma.shop.update({
        where: { id: ctx.shop.id },
        data: { setupDismissedAt: intent === "dismiss_setup" ? new Date() : null },
      });
      return { ok: true, message: intent === "dismiss_setup" ? "Setup guide hidden." : "Setup guide restored." };
    }
    return { ok: false, error: "Unknown action." };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

export async function detailLoader(ctx: StoreContext, id: string) {
  const detail = await disputeDetail(ctx, id).catch((error) => {
    // Unknown id, or another store's: a 404, not a 500 and a logged error.
    if (error instanceof UserFacingError) throw new Response("Dispute not found", { status: 404 });
    throw error;
  });
  const plan = planFor(ctx.shop.plan);
  const allowance = await canBuildPack(ctx.shop);
  return {
    ...detail,
    // True when building this dispute's first pack would hit the monthly limit.
    outOfPacks: !detail.snapshot && !allowance.ok,
    packsLimit: Number.isFinite(allowance.limit) ? allowance.limit : null,
    shopDomain: ctx.shop.domain,
    aiDrafts: plan.aiDrafts && aiAvailable(),
    planAllowsAi: plan.aiDrafts,
    isDemo: ctx.isDemo,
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
  draft: { refusedWhenLocked: true },
  save: { refusedWhenLocked: true },
  save_shopify: { refusedWhenLocked: true },
  submit: { refusedWhenLocked: true },
  accept: { refusedWhenLocked: true },
  fight: { refusedWhenLocked: true },
  undecide: { refusedWhenLocked: true },
  save_notes: { refusedWhenLocked: true },
};

/**
 * Intents that write to Shopify. A double-clicked Submit or two tabs would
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
const SERIALIZED_INTENTS = new Set(["submit", "save_shopify"]);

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
    if (SERIALIZED_INTENTS.has(intent)) {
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
    return { ok: false, error: messageOf(error) };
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
          return { ok: true, message: `Draft v${draft.version} ready (${draft.source === "AI" ? "written by Claude" : "template"}).` };
        } catch (error) {
          // Drafting builds the pack first when there is none, which can hit the plan limit.
          if (error instanceof PlanLimitError) return { ok: false, error: error.message, code: "plan_limit" };
          throw error;
        }
      }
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
        return {
          ok: true,
          message: result.submitted
            ? `Response v${result.version} submitted. The bank usually decides within 60-75 days.`
            : `Response v${result.version} saved to the dispute in Shopify. It has not been sent to the bank yet.`,
        };
      }
      case "save_notes": {
        const { changed } = await saveEvidenceNotes(ctx, id, String(form.get("evidenceNotes") ?? ""));
        if (!changed) return { ok: true, message: "Notes unchanged." };
        const hasDraft = Boolean(await latestDraft(id));
        return {
          ok: true,
          message: hasDraft ? "Notes saved. Redraft the response to add them to it." : "Notes saved. They'll be part of the response when you draft it.",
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
    return { ok: false, error: messageOf(error) };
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
    planHasAlerts: planFor(ctx.shop.plan).deadlineAlerts,
    emailConfigured: emailConfigured(),
    aiConfigured: aiAvailable(),
    privacy: await privacyRequests(ctx.shop.domain),
    isDemo: ctx.isDemo,
  };
}

export async function settingsAction(ctx: StoreContext, request: Request): Promise<ActionResult> {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "save");
  try {
    if (intent === "test_email") {
      // The public demo lets anyone type an address, so it must never send real
      // mail. SettingsView also hides the button there; this covers a hand-made request.
      if (ctx.isDemo) return { ok: false, error: "The demo doesn't send email. In your store this sends a test to your alert address." };
      if (!emailConfigured()) return { ok: false, error: "Emails aren't switched on for this StorePilot server yet." };
      const to = (ctx.shop.alertEmail ?? ctx.shop.email ?? "").trim();
      if (!to) return { ok: false, error: "Add an address under Emails and save first." };
      const sent = await sendEmail({
        to,
        subject: "StorePilot test email",
        text: `This is a test from StorePilot for ${ctx.shop.name ?? ctx.shop.domain}. Deadline alerts and monthly summaries will arrive at this address.`,
      });
      return sent.sent
        ? { ok: true, message: `Test email sent to ${to}. If it isn't in your inbox in a few minutes, check spam.` }
        : { ok: false, error: `The test email couldn't be sent (${sent.reason}).` };
    }
    if (intent === "reload_policies") {
      await prisma.shop.update({ where: { id: ctx.shop.id }, data: { refundPolicy: null, shippingPolicy: null } });
      const fresh = await prisma.shop.findUniqueOrThrow({ where: { id: ctx.shop.id } });
      ctx.shop = await refreshShopDetails(fresh, ctx.admin);
      return { ok: true, message: "Policies reloaded from your store." };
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
    return { ok: false, error: messageOf(error) };
  }
}

/** JSON export for a customers/data_request, for the merchant to pass on. */
export async function privacyExport(ctx: StoreContext, requestId: string) {
  const row = await prisma.gdprRequest.findFirst({
    where: { id: requestId, shopDomain: ctx.shop.domain, topic: "customers/data_request" },
  });
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(row.result ?? "{}", {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="storepilot-data-request-${row.id}.json"`,
    },
  });
}
