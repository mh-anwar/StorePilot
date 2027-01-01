// Dispute detail: the recommendation, the evidence pack, the response editor
// and the history. Nothing reaches the bank until the merchant confirms.

import { useEffect, useMemo, useRef, useState } from "react";
import { useBlocker, useFetcher } from "react-router";
import type { ActionResult } from "../lib/action-result";
import { FIELD_LABELS, fieldLimit, TEXT_FIELDS } from "../lib/disputes/evidence-input";
import { NOTES_LIMIT } from "../lib/disputes/draft/template";
import { evidenceProgress, fixHint } from "../lib/disputes/fix-hints";
import { codeLabel, lookupNetworkCode } from "../lib/disputes/network-codes";
import { disputeTimeline } from "../lib/disputes/timeline";
import type { DraftView } from "../lib/disputes/records.server";
import type { DraftMeta } from "../lib/disputes/views.server";
import type { Assessment, EvidenceTextField, OrderSnapshot } from "../lib/disputes/types";
import { guideBySlug, guideForReason } from "../lib/guides";
import { Flash } from "./Flash";
import { editorControls, type Fields } from "./dispute/editor-controls";
import { AiTrialNote } from "./dispute/AiTrialNote";
import { PLANS } from "../lib/billing/plans";
import { PacketDownload } from "../lib/disputes/packet/PacketDownload";
import { Benchmark } from "./dispute/Benchmark";
import { capitalize } from "./Inbox";
import { deadlineLabel } from "../lib/disputes/deadline";
import {
  formatDate,
  formatMoney,
  RECOMMENDATION_LABEL,
  RECOMMENDATION_TONE,
  safeHttpUrl,
  scoreTone,
  STATUS_LABEL,
  STATUS_TONE,
  timeAgo,
} from "./format";

export interface DetailData {
  dispute: {
    id: string;
    shopifyId: string;
    orderId: string | null;
    orderName: string | null;
    type: string;
    status: string;
    reason: string;
    reasonLabel: string;
    networkReasonCode: string | null;
    amountCents: number;
    currencyCode: string;
    initiatedAt: string;
    evidenceDueBy: string | null;
    evidenceSentOn: string | null;
    finalizedOn: string | null;
    daysLeft: number | null;
    hoursLeft: number | null;
    /** "Dec 10, 11:59 PM EST" in the shop's zone. */
    dueBy?: string | null;
    decision: string | null;
    redactedAt: string | null;
    snapshotAt: string | null;
    evidenceNotes?: string;
  };
  editable: boolean;
  snapshot: OrderSnapshot | null;
  assessment: Assessment | null;
  /** The latest version, and the submitted one when that is older. */
  drafts: DraftView[];
  /** Every version, newest first, without the letters (for the version list). */
  versions?: DraftMeta[];
  activity: Array<{ id: string; kind: string; message: string; actor: string | null; createdAt: string }>;
  plan: string;
  shopDomain: string;
  aiDrafts: boolean;
  planAllowsAi: boolean;
  /** Free: the next draft would be the one free Claude draft / that draft was used. */
  aiTrialAvailable?: boolean;
  aiTrialUsed?: boolean;
  outOfPacks: boolean;
  packsLimit: number | null;
  /** The open dispute to answer after this one, for the after-submit banner. */
  nextOpenDisputeId?: string | null;
  nextOpenDisputeOrder?: string | null;
  isDemo: boolean;
}

/** Fields that matter most for each reason; the rest hide behind "all fields". */
const REASON_FIELDS: Record<string, EvidenceTextField[]> = {
  FRAUDULENT: ["accessActivityLog"],
  UNRECOGNIZED: ["accessActivityLog"],
  PRODUCT_NOT_RECEIVED: [],
  PRODUCT_UNACCEPTABLE: ["refundPolicyDisclosure", "refundRefusalExplanation"],
  CREDIT_NOT_PROCESSED: ["refundPolicyDisclosure", "refundRefusalExplanation"],
  SUBSCRIPTION_CANCELLED: ["cancellationPolicyDisclosure", "cancellationRebuttal"],
};

/** Actions on the response editor: their result shows next to its buttons. */
const EDITOR_INTENTS = new Set(["draft", "save", "save_shopify", "submit", "check_submission", "restore"]);

const CUSTOMER_FIELDS: EvidenceTextField[] = ["customerFirstName", "customerLastName", "customerEmailAddress"];

/** Inquiries get the inquiry guide; chargebacks get the guide for their reason. */
const guideFor = (d: { type: string; reason: string }) =>
  d.type === "INQUIRY" ? guideBySlug("inquiry") : guideForReason(d.reason);

const STATUS_ICON = { strong: "check-circle", weak: "alert-circle", missing: "x-circle" } as const;
const STATUS_TONE_ITEM = { strong: "success", weak: "caution", missing: "critical" } as const;

function textFields(draft: DraftView | undefined): Fields {
  const out: Fields = {};
  if (!draft) return out;
  for (const key of TEXT_FIELDS) {
    const v = draft.fields[key];
    if (typeof v === "string") out[key] = v;
  }
  return out;
}

export function DisputeView({ data, base }: { data: DetailData; base: string }) {
  const fetcher = useFetcher<ActionResult>();
  const { dispute: d, snapshot, assessment, drafts, editable } = data;
  const latest = drafts[0];
  const [fields, setFields] = useState<Fields>(() => textFields(latest));
  const [showAll, setShowAll] = useState(false);
  const [reviewed, setReviewed] = useState<Fields | null>(null);
  const [confirmRedraft, setConfirmRedraft] = useState(false);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const savedNotes = d.evidenceNotes ?? "";
  const [notes, setNotes] = useState(savedNotes);
  const [loadedNotes, setLoadedNotes] = useState(savedNotes);
  if (savedNotes !== loadedNotes) {
    setLoadedNotes(savedNotes);
    setNotes(savedNotes);
  }
  const busy = fetcher.state !== "idle";
  const pending = fetcher.formData?.get("intent");
  // Which button the last result belongs to: editor results show next to the
  // editor's buttons (far down the page), the rest at the top.
  const [lastIntent, setLastIntent] = useState<string | null>(null);
  const editorResult = lastIntent !== null && EDITOR_INTENTS.has(lastIntent);

  // A new version arrived (drafted, saved, submitted): load it into the editor.
  // Adjusting state during render is React's recommended pattern for this.
  const [loadedId, setLoadedId] = useState(latest?.id);
  if (latest?.id !== loadedId) {
    setLoadedId(latest?.id);
    setFields(textFields(latest));
    if (lastIntent !== "submit") setReviewed(null);
    setConfirmRedraft(false);
  }

  const checkError = editable && fetcher.data?.ok === false && fetcher.data.code === "check_submission"
    ? fetcher.data.error
    : null;
  const notesDirty = notes.trim() !== savedNotes.trim();
  const { dirty, confirming, canDraft, canReview, canSubmit, canRestore } = editorControls({
    fields,
    saved: textFields(latest),
    reviewed,
    editable,
    busy,
    checkRequired: Boolean(checkError),
    notesDirty,
  });
  function editField(key: EvidenceTextField, value: string) {
    setReviewed(null);
    setFields((f) => ({ ...f, [key]: value }));
  }
  const versions = data.versions ?? drafts;
  // Redrafting replaces the letter on screen. Unsaved edits would be lost, and
  // saved ones disappear from view, so both ask first.
  const editedLetter = latest?.source === "MERCHANT";
  // Shopify didn't link an order: there is nothing to build a pack or a draft
  // from, but the merchant can still write the letter and submit it.
  const hasOrder = Boolean(d.orderId);
  const manual = !latest && editable && !hasOrder;
  const visible = useMemo(() => {
    const keys = new Set<EvidenceTextField>(["uncategorizedText", ...(REASON_FIELDS[d.reason] ?? [])]);
    for (const k of TEXT_FIELDS) if (fields[k]?.trim() && !CUSTOMER_FIELDS.includes(k)) keys.add(k);
    if (showAll) for (const k of TEXT_FIELDS) if (!CUSTOMER_FIELDS.includes(k)) keys.add(k);
    return TEXT_FIELDS.filter((k) => keys.has(k));
  }, [d.reason, fields, showAll]);

  // Leaving with unsaved edits asks first: in-app links (breadcrumb, app nav,
  // "Answer the next one") through the router, closing or reloading the tab
  // through the browser. Saved edits reload into the editor, so a successful
  // save clears this.
  const unsaved = editable && (dirty || notesDirty);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => unsaved && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    // Saved (or undone) while the question was up: nothing left to warn about.
    if (!unsaved) blocker.reset();
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }, [blocker, unsaved]);

  // A second action on the same fetcher would interrupt the first one's
  // result. Also cover rapid clicks before React has rendered the busy state.
  const sending = useRef(false);
  const send = (intent: string, extra: Record<string, string> = {}) => {
    if (!editable || busy || sending.current) return;
    if (intent === "draft" && !canDraft) return;
    if (intent === "restore" && !canRestore) return;
    if (intent === "submit" && !canSubmit) return;
    sending.current = true;
    if (intent !== "submit") setReviewed(null);
    setLastIntent(intent);
    void fetcher.submit({ intent, ...extra }, { method: "post" }).finally(() => {
      sending.current = false;
    });
  };
  const run = (intent: string, withFields = false) => send(intent, withFields ? normalizeForSubmit(fields) : {});

  const due = deadlineLabel(d.hoursLeft);
  const progress = assessment ? evidenceProgress(assessment.checklist) : null;
  const timeline = useMemo(() => disputeTimeline(d, data.activity), [d, data.activity]);
  const heading = `${d.orderName ?? "Dispute"} · ${capitalize(d.reasonLabel)}`;
  const netCode = lookupNetworkCode(d.networkReasonCode, snapshot?.payment.cardBrand);

  return (
    <s-page heading={heading} inlineSize="large">
      <s-link slot="breadcrumb-actions" href={base}>
        Disputes
      </s-link>
      {editable && !snapshot && hasOrder ? (
        <s-button disabled={busy || undefined} slot="primary-action" variant="primary" loading={(busy && pending === "build") || undefined} onClick={() => run("build")}>
          Build evidence pack
        </s-button>
      ) : null}
      {editable && snapshot ? (
        <s-button disabled={busy || undefined} slot="secondary-actions" loading={(busy && pending === "build") || undefined} onClick={() => run("build")}>
          Refresh evidence
        </s-button>
      ) : null}

      <s-stack gap="base">
        {blocker.state === "blocked" ? (
          <s-banner tone="warning" heading="You have unsaved changes">
            <s-stack gap="small-200">
              <s-text>
                {dirty
                  ? "Your edits to the response aren't saved. Leave anyway, or stay and press Save draft."
                  : "Your notes for the bank aren't saved. Leave anyway, or stay and press Save notes."}
              </s-text>
              <s-stack direction="inline" gap="small-200">
                <s-button variant="primary" onClick={() => blocker.reset()}>
                  Stay on this page
                </s-button>
                <s-button tone="critical" onClick={() => blocker.proceed()}>
                  Leave without saving
                </s-button>
              </s-stack>
            </s-stack>
          </s-banner>
        ) : null}
        {editorResult ? null : <Flash result={fetcher.data} base={base} />}
        <StatusBanner data={data} base={base} />
        {editable && !hasOrder && !d.redactedAt ? (
          <s-banner tone="info" heading="Shopify didn't link this dispute to an order">
            StorePilot can&apos;t read the order, payment checks or shipping for it, so there is no evidence pack or drafted
            letter. Write the response yourself under Response to the bank: it goes to Shopify and the bank the same way.
          </s-banner>
        ) : null}
        {editable && hasOrder && data.outOfPacks && !fetcher.data ? (
          <s-banner tone="warning" heading="Your evidence packs for this month are used up">
            <s-stack gap="small-200">
              <s-text>
                {`This dispute is for ${formatMoney(d.amountCents, d.currencyCode)} and your plan includes ${data.packsLimit ?? 0} packs a month. ${
                  (data.packsLimit ?? 0) >= PLANS.growth.packsPerMonth
                    ? "Pro has unlimited packs"
                    : `Growth has ${PLANS.growth.packsPerMonth} and Pro is unlimited`
                }, so you can still answer this one before its deadline.`}
              </s-text>
              <s-stack direction="inline">
                <s-button href={`${base}/billing`} variant="primary">
                  See plans
                </s-button>
              </s-stack>
            </s-stack>
          </s-banner>
        ) : null}

        <s-query-container>
        <s-grid gridTemplateColumns="@container (inline-size > 860px) 2fr 1fr, 1fr" gap="base">
          <s-stack gap="base">
            {/* Recommendation */}
            <s-section heading="Recommendation">
              {assessment ? (
                <s-stack gap="base">
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-badge size="large" tone={RECOMMENDATION_TONE[assessment.recommendation]}>
                      {RECOMMENDATION_LABEL[assessment.recommendation]}
                    </s-badge>
                    <s-badge tone={scoreTone(assessment.score)}>{`Evidence ${assessment.score}/100`}</s-badge>
                  </s-stack>
                  <s-unordered-list>
                    {assessment.reasons.map((r) => (
                      <s-list-item key={r}>{r}</s-list-item>
                    ))}
                  </s-unordered-list>
                  <s-divider />
                  <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                    <s-heading>What the bank will look for</s-heading>
                    {guideFor(d) ? (
                      <s-link href={`/guides/${guideFor(d)!.slug}`} target="_blank">
                        How these disputes are judged
                      </s-link>
                    ) : null}
                  </s-stack>
                  {progress ? (
                    <s-stack gap="small-200">
                      <s-progress
                        value={progress.strong}
                        max={progress.total}
                        tone={progress.strong === progress.total ? "success" : progress.missing > progress.strong ? "critical" : "caution"}
                        accessibilityLabel="Evidence completeness"
                      />
                      <s-text color="subdued">
                        {`${progress.strong} of ${progress.total} strong` +
                          (progress.weak ? ` · ${progress.weak} weak` : "") +
                          (progress.missing ? ` · ${progress.missing} missing` : "")}
                      </s-text>
                    </s-stack>
                  ) : null}
                  <s-stack gap="small-200">
                    {assessment.checklist.map((item) => {
                      const hint = editable ? fixHint(item) : null;
                      return (
                        <s-stack key={item.key} direction="inline" gap="small-200" alignItems="start">
                          <s-icon type={STATUS_ICON[item.status]} tone={STATUS_TONE_ITEM[item.status]} />
                          <s-stack gap="none">
                            <s-text type="strong">{item.label}</s-text>
                            <s-text color="subdued">{item.detail}</s-text>
                            {hint ? (
                              <s-text>
                                {`How to fix: ${hint.text} `}
                                {hint.kind === "settings" ? <s-link href={`${base}/settings`}>Open settings</s-link> : null}
                              </s-text>
                            ) : null}
                          </s-stack>
                        </s-stack>
                      );
                    })}
                  </s-stack>
                  {editable && progress && progress.fixable > 0 ? (
                    <s-box padding="base" background="subdued" borderRadius="base">
                      <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                        <s-text>
                          <span suppressHydrationWarning>
                            {`Fixed something in Shopify? Refresh to read the order again. It's free and doesn't use a pack.${
                              d.snapshotAt ? ` Last read ${timeAgo(d.snapshotAt)}.` : ""
                            }`}
                          </span>
                        </s-text>
                        <s-button disabled={busy || undefined} icon="refresh" loading={(busy && pending === "build") || undefined} onClick={() => run("build")}>
                          Refresh evidence
                        </s-button>
                      </s-stack>
                    </s-box>
                  ) : null}
                </s-stack>
              ) : (
                <s-paragraph color="subdued">
                  {d.redactedAt
                    ? "The customer's data was erased at their request, so this pack can't be rebuilt."
                    : !hasOrder
                      ? "Without a linked order there's no evidence pack to score. Describe what happened in your letter, and attach anything that proves it in Shopify."
                      : "Build the evidence pack to see how strong this case is. StorePilot reads the order, payment checks, shipping and the customer's history from Shopify."}
                </s-paragraph>
              )}
            </s-section>
            <Benchmark data={data} />

            {/* Merchant's own evidence */}
            {editable || savedNotes ? (
              <s-section heading="Your notes for the bank">
                <s-stack gap="small-200">
                  <s-text-area
                    label="Anything Shopify doesn't show"
                    details="For example, the customer emailed on Aug 3 to say the package arrived. Saving notes doesn't update an existing letter. Include any important facts in the response."
                    name="evidenceNotes"
                    rows={4}
                    maxLength={NOTES_LIMIT}
                    value={notes}
                    readOnly={(!editable || busy) || undefined}
                    onInput={(e) => {
                      setReviewed(null);
                      setConfirmRedraft(false);
                      setNotes(e.currentTarget.value);
                    }}
                  />
                  {editable ? (
                    <s-stack direction="inline">
                      <s-button
                        disabled={(busy || !notesDirty) || undefined}
                        loading={(busy && pending === "save_notes") || undefined}
                        onClick={() => send("save_notes", { evidenceNotes: notes })}
                      >
                        Save notes
                      </s-button>
                    </s-stack>
                  ) : null}
                </s-stack>
              </s-section>
            ) : null}

            {/* Response editor */}
            <s-section heading="Response to the bank">
              {editable && notesDirty ? (
                <s-banner tone="warning" heading="You have unsaved notes">
                  Save your notes or undo your changes before you continue. Check that the letter includes the facts you want the bank to see.
                </s-banner>
              ) : null}
              {latest && !d.redactedAt && d.evidenceSentOn && !latest.submittedAt ? (
                <s-banner tone="info" heading="This is your latest local draft">
                  It may differ from the response the bank received. Check the dispute in Shopify admin to see what was sent.
                </s-banner>
              ) : null}
              {!latest && !editable ? (
                <s-paragraph color="subdued">No response was prepared in StorePilot.</s-paragraph>
              ) : !latest && !manual ? (
                <s-stack gap="base">
                  <s-paragraph>
                    {data.aiDrafts
                      ? "Claude will write a rebuttal from the evidence pack. You can edit every word before anything is sent."
                      : data.aiTrialAvailable
                        ? "Claude will write this rebuttal from the evidence pack: your one free AI draft on the Free plan. You can edit every word before anything is sent."
                      : data.isDemo
                        ? "In the demo, StorePilot writes this rebuttal from the evidence pack with its built-in templates. On your store, Growth and Pro drafts are written by Claude."
                      : data.planAllowsAi
                        ? "StorePilot will write a rebuttal from the evidence pack using its built-in templates, because Claude drafting is unavailable right now."
                        : "StorePilot will write a rebuttal from the evidence pack using its built-in templates. Growth and Pro plans get drafts written by Claude."}
                  </s-paragraph>
                  <s-button disabled={!canDraft || undefined} variant="primary" loading={(busy && pending === "draft") || undefined} onClick={() => run("draft")}>
                    Draft the response
                  </s-button>
                </s-stack>
              ) : (
                <s-stack gap="base">
                  {latest ? (
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-badge tone={latest.source === "AI" ? "info" : "neutral"}>
                        {latest.source === "AI" ? "Written by Claude" : latest.source === "TEMPLATE" ? "Template draft" : "Edited by you"}
                      </s-badge>
                      <s-text color="subdued"><span suppressHydrationWarning>{`Version ${latest.version} · ${timeAgo(latest.createdAt)}`}</span></s-text>
                      {latest.submittedAt ? <s-badge tone="success">Submitted</s-badge> : latest.savedToShopifyAt ? <s-badge>Saved in Shopify</s-badge> : null}
                    </s-stack>
                  ) : (
                    <s-paragraph>
                      Write the letter to the bank: what was ordered, what happened, and why the charge is valid. Save draft keeps it here; nothing is sent until you submit.
                    </s-paragraph>
                  )}
                  <AiTrialNote planAllowsAi={data.planAllowsAi} aiTrialUsed={data.aiTrialUsed} drafts={versions} base={base} />
                  {fields.uncategorizedText?.trim() ? (
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-button
                        variant="tertiary"
                        icon="clipboard"
                        onClick={() => {
                          void copyText(fields.uncategorizedText ?? "").then((ok) => {
                            setCopied(ok ? "ok" : "failed");
                            if (ok && typeof shopify !== "undefined") shopify.toast?.show("Letter copied");
                          });
                        }}
                      >
                        Copy letter
                      </s-button>
                      {copied === "ok" ? <s-text color="subdued">Copied to the clipboard.</s-text> : null}
                      {copied === "failed" ? (
                        <s-text tone="critical">Your browser blocked copying. Select the text below and copy it instead.</s-text>
                      ) : null}
                    </s-stack>
                  ) : null}

                  {editable && latest?.notes.length ? (
                    <s-banner tone="info" heading="Before you submit">
                      <s-unordered-list>
                        {latest.notes.map((n) => (
                          <s-list-item key={n}>{n}</s-list-item>
                        ))}
                      </s-unordered-list>
                    </s-banner>
                  ) : null}

                  {visible.map((key) => (
                    <s-text-area
                      key={key}
                      label={FIELD_LABELS[key]}
                      name={key}
                      rows={key === "uncategorizedText" ? 14 : 4}
                      value={fields[key] ?? ""}
                      readOnly={(!editable || busy) || undefined}
                      maxLength={fieldLimit(key)}
                      onInput={(e) => editField(key, e.currentTarget.value)}
                    />
                  ))}

                  <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="small-200">
                    {CUSTOMER_FIELDS.map((key) => (
                      <s-text-field
                        key={key}
                        label={FIELD_LABELS[key]}
                        name={key}
                        value={fields[key] ?? ""}
                        readOnly={(!editable || busy) || undefined}
                        onInput={(e) => editField(key, e.currentTarget.value)}
                      />
                    ))}
                  </s-grid>

                  {editable ? (
                    <s-stack gap="base">
                      {!showAll ? (
                        <s-link onClick={() => setShowAll(true)}>Show every evidence field</s-link>
                      ) : null}
                      {confirmRedraft && dirty ? (
                        <s-banner tone="warning" heading="Redraft and lose your unsaved edits?">
                          <s-stack direction="inline" gap="small-200">
                            <s-button disabled={!canDraft || undefined} onClick={() => run("draft")}>Redraft anyway</s-button>
                            <s-button disabled={busy || undefined} variant="primary" onClick={() => { setConfirmRedraft(false); run("save", true); }}>
                              Save my edits instead
                            </s-button>
                          </s-stack>
                        </s-banner>
                      ) : confirmRedraft ? (
                        <s-banner tone="warning" heading="Replace your edited letter with a new draft?">
                          <s-stack gap="small-200">
                            <s-text>
                              {`Your edits stay saved as version ${latest?.version}. You can bring them back under Versions.`}
                            </s-text>
                            <s-stack direction="inline" gap="small-200">
                              <s-button disabled={!canDraft || undefined} loading={(busy && pending === "draft") || undefined} onClick={() => run("draft")}>
                                Redraft
                              </s-button>
                              <s-button disabled={busy || undefined} onClick={() => setConfirmRedraft(false)}>Keep my letter</s-button>
                            </s-stack>
                          </s-stack>
                        </s-banner>
                      ) : null}
                      {checkError ? (
                        <s-banner tone="warning" heading="Check the submission in Shopify">
                          <s-stack gap="small-200">
                            <s-text>{checkError}</s-text>
                            <s-text>Checking the status won&apos;t send your evidence again.</s-text>
                            <s-stack direction="inline" gap="small-200">
                              <s-button
                                variant="primary"
                                disabled={busy || undefined}
                                loading={(busy && pending === "check_submission") || undefined}
                                onClick={() => run("check_submission")}
                              >
                                Check submission status
                              </s-button>
                              <s-button disabled={busy || undefined} onClick={() => { setReviewed(null); fetcher.reset(); }}>
                                Back to review
                              </s-button>
                            </s-stack>
                          </s-stack>
                        </s-banner>
                      ) : confirming ? (
                        <s-banner tone="critical" heading="Submit this response to the bank?">
                          <s-stack gap="base">
                            <s-paragraph>
                              {`Shopify sends it to the cardholder's bank for ${formatMoney(d.amountCents, d.currencyCode)}. A dispute gets one submission: you can't change or add evidence afterwards.`}
                            </s-paragraph>
                            {snapshot && !d.redactedAt ? (
                              <s-paragraph>
                                StorePilot sends the letter and the fields above, not the evidence packet PDF. To include the PDF, add it to the dispute in Shopify before you submit.
                              </s-paragraph>
                            ) : null}
                            {lastIntent === "submit" && !busy && fetcher.data && !fetcher.data.ok ? (
                              <s-text tone="critical">{fetcher.data.error}</s-text>
                            ) : null}
                            <s-stack direction="inline" gap="small-200">
                              <s-button variant="primary" tone="critical" disabled={!canSubmit || undefined} loading={(busy && pending === "submit") || undefined} onClick={() => run("submit", true)}>
                                Submit to the bank
                              </s-button>
                              <s-button disabled={busy || undefined} onClick={() => setReviewed(null)}>Cancel</s-button>
                            </s-stack>
                          </s-stack>
                        </s-banner>
                      ) : (
                        <s-stack direction="inline" gap="small-200">
                          <s-button variant="primary" disabled={!canReview || undefined} onClick={() => { setConfirmRedraft(false); setReviewed(fields); }}>
                            Submit to the bank…
                          </s-button>
                          <s-button disabled={busy || undefined} loading={(busy && pending === "save_shopify") || undefined} onClick={() => run("save_shopify", true)}>
                            Save to Shopify
                          </s-button>
                          <s-button disabled={(busy || !dirty) || undefined} loading={(busy && pending === "save") || undefined} onClick={() => run("save", true)}>
                            Save draft
                          </s-button>
                          {hasOrder ? (
                            <s-button
                              variant="tertiary"
                              disabled={!canDraft || undefined}
                              loading={(busy && pending === "draft") || undefined}
                              onClick={() => (dirty || editedLetter ? setConfirmRedraft(true) : run("draft"))}
                            >
                              Redraft
                            </s-button>
                          ) : null}
                        </s-stack>
                      )}
                    </s-stack>
                  ) : null}
                  {versions.length > 1 ? (
                    <Versions
                      versions={versions}
                      currentId={latest?.id ?? ""}
                      editable={editable}
                      dirty={dirty}
                      canRestore={canRestore}
                      restoring={busy && pending === "restore" ? String(fetcher.formData?.get("draftId") ?? "") : null}
                      onRestore={(draftId) => send("restore", { draftId })}
                    />
                  ) : null}
                </s-stack>
              )}
              {editorResult && !checkError && !(lastIntent === "submit" && confirming && editable) ? (
                <s-box paddingBlockStart="base">
                  <Flash result={fetcher.data} base={base} />
                </s-box>
              ) : null}
            </s-section>
          </s-stack>

          <s-stack gap="base">
            <s-section heading="Dispute">
              <s-stack gap="small-200">
                <Row label="Amount" value={formatMoney(d.amountCents, d.currencyCode)} />
                <Row label="Status" badge={{ text: STATUS_LABEL[d.status] ?? d.status, tone: STATUS_TONE[d.status] }} />
                {d.status === "NEEDS_RESPONSE" ? (
                  <Row label="Evidence due" value={d.dueBy ?? formatDate(d.evidenceDueBy)} badge={{ text: due.text, tone: due.tone }} />
                ) : null}
                <Row label="Type" value={d.type === "INQUIRY" ? "Inquiry" : "Chargeback"} />
                <Row label="Reason" value={`${capitalize(d.reasonLabel)}${d.networkReasonCode && !netCode ? ` (code ${d.networkReasonCode})` : ""}`} />
                {netCode ? (
                  <s-stack direction="inline" justifyContent="space-between" gap="small-200">
                    <s-text color="subdued">Network code</s-text>
                    <s-link href={`/reason-codes/${netCode.slug}`} target="_blank">
                      {codeLabel(netCode)}: {netCode.title}
                    </s-link>
                  </s-stack>
                ) : null}
                <Row label="Opened" value={formatDate(d.initiatedAt)} />
                {d.evidenceSentOn ? <Row label="Evidence sent" value={formatDate(d.evidenceSentOn)} /> : null}
                {d.finalizedOn ? <Row label="Closed" value={formatDate(d.finalizedOn)} /> : null}
              </s-stack>
              {editable ? (
                <s-box paddingBlockStart="base">
                  {d.decision === "ACCEPT" ? (
                    <s-button disabled={busy || undefined} loading={(busy && pending === "undecide") || undefined} onClick={() => run("undecide")}>
                      Undo accept
                    </s-button>
                  ) : (
                    <s-button disabled={busy || undefined} tone="critical" variant="tertiary" loading={(busy && pending === "accept") || undefined} onClick={() => run("accept")}>
                      Accept the chargeback (don&apos;t fight)
                    </s-button>
                  )}
                </s-box>
              ) : null}
            </s-section>

            {snapshot ? <OrderFacts s={snapshot} reason={d.reason} /> : null}

            {/* Evidence packet PDF (track D): needs a pack; erased disputes have none. */}
            {snapshot && !d.redactedAt ? (
              <s-section heading="Evidence packet">
                <PacketDownload href={`${base}/disputes/${d.id}/packet.pdf`} editable={editable} />
              </s-section>
            ) : null}

            <s-section heading="Timeline">
              <s-stack gap="small-200">
                {timeline.map((e) => (
                  <s-stack key={e.id} direction="inline" gap="small-200" alignItems="start">
                    <s-icon type={e.icon} tone={e.tone === "neutral" ? undefined : e.tone} />
                    <s-stack gap="none">
                      <s-text type={e.milestone ? "strong" : undefined}>{e.text}</s-text>
                      <s-text color="subdued">
                        <span suppressHydrationWarning>
                          {e.milestone
                            ? `${formatDate(e.at)}${e.upcoming ? ` · ${due.text}` : ""}`
                            : `${timeAgo(e.at)}${e.actor ? ` · ${e.actor}` : ""}`}
                        </span>
                      </s-text>
                    </s-stack>
                  </s-stack>
                ))}
              </s-stack>
            </s-section>
          </s-stack>
        </s-grid>
        </s-query-container>
      </s-stack>
    </s-page>
  );
}

/** Clipboard API first; the hidden-textarea fallback covers iframes without clipboard permission. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

const SOURCE_LABEL: Record<string, string> = { AI: "Written by Claude", TEMPLATE: "Template draft", MERCHANT: "Edited by you" };

/** Earlier versions of the letter, newest first, each one a click away from being current again. */
function Versions(props: {
  versions: Array<Pick<DraftMeta, "id" | "version" | "source" | "createdAt" | "submittedAt" | "savedToShopifyAt">>;
  currentId: string;
  editable: boolean;
  dirty: boolean;
  canRestore: boolean;
  restoring: string | null;
  onRestore: (draftId: string) => void;
}) {
  return (
    <s-stack gap="small-200">
      <s-heading>Versions</s-heading>
      {props.editable && props.dirty ? (
        <s-text>Save your draft before restoring an earlier version.</s-text>
      ) : null}
      {props.versions.map((v) => (
        <s-stack key={v.id} direction="inline" gap="small-200" alignItems="center">
          <s-text>
            <span suppressHydrationWarning>{`v${v.version} · ${SOURCE_LABEL[v.source] ?? v.source} · ${timeAgo(v.createdAt)}`}</span>
          </s-text>
          {v.submittedAt ? <s-badge tone="success">Submitted</s-badge> : v.savedToShopifyAt ? <s-badge>Saved in Shopify</s-badge> : null}
          {v.id === props.currentId ? (
            <s-badge tone="info">Current</s-badge>
          ) : props.editable ? (
            <s-button variant="tertiary" disabled={!props.canRestore || undefined} loading={props.restoring === v.id || undefined} onClick={() => props.onRestore(v.id)}>
              Restore
            </s-button>
          ) : null}
        </s-stack>
      ))}
    </s-stack>
  );
}

/** Empty fields must be sent too, so clearing a field actually clears it. */
function normalizeForSubmit(fields: Fields): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of TEXT_FIELDS) out[key] = fields[key] ?? "";
  return out;
}

function StatusBanner({ data, base }: { data: DetailData; base: string }) {
  const d = data.dispute;
  if (d.status === "WON") return <s-banner tone="success" heading="You won this dispute">The funds were returned to your payout balance.</s-banner>;
  if (d.status === "LOST") return <s-banner tone="critical" heading="This dispute was lost">The bank sided with the cardholder.</s-banner>;
  if (d.status === "UNDER_REVIEW") return <SubmittedBanner data={data} base={base} />;
  if (d.status === "NEEDS_RESPONSE" && d.hoursLeft !== null && d.hoursLeft < 0)
    return <s-banner tone="critical" heading="The evidence deadline has passed">Shopify no longer accepts a response for this dispute.</s-banner>;
  if (d.decision === "ACCEPT")
    return <s-banner tone="info" heading="You chose not to fight this one">It will close when the deadline passes. You can change your mind until then.</s-banner>;
  if (d.type === "INQUIRY")
    return (
      <s-banner tone="info" heading="This is an inquiry, not a chargeback yet">
        The bank is asking for information before deciding. A good answer now often stops it from becoming a chargeback.
      </s-banner>
    );
  return null;
}

/**
 * After a submit: what happens next, what was sent, and the next dispute to
 * answer, so the merchant isn't left on a finished page wondering what now.
 */
function SubmittedBanner({ data, base }: { data: DetailData; base: string }) {
  const d = data.dispute;
  // Evidence can also be submitted from Shopify admin; then no draft here carries a submittedAt.
  const sent = data.drafts.find((v) => v.submittedAt);
  const nextHref = data.nextOpenDisputeId ? `${base}/disputes/${data.nextOpenDisputeId}` : null;
  return (
    <s-banner tone="success" heading="Response submitted to the bank">
      <s-stack gap="small-200">
        <s-text>
          {sent
            ? `StorePilot sent response v${sent.version} on ${formatDate(sent.submittedAt)}.`
            : d.evidenceSentOn
              ? `Shopify reports that evidence was sent on ${formatDate(d.evidenceSentOn)}.`
              : "Shopify reports this dispute is under review."}
        </s-text>
        <s-text>
          The bank decides next, usually within 60-75 days. You don&apos;t need to do anything until then. When Shopify
          reports the outcome it shows on this page, and in your monthly summary email if that&apos;s switched on.
        </s-text>
        {nextHref ? (
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-button variant="primary" href={nextHref}>
              {`Answer the next one${data.nextOpenDisputeOrder ? `: ${data.nextOpenDisputeOrder}` : ""}`}
            </s-button>
            <s-link href={base}>Back to disputes</s-link>
          </s-stack>
        ) : (
          <s-text color="subdued">No other dispute needs a response right now.</s-text>
        )}
      </s-stack>
    </s-banner>
  );
}

function Row({ label, value, badge }: { label: string; value?: string; badge?: { text: string; tone?: string } }) {
  return (
    <s-stack direction="inline" justifyContent="space-between" gap="small-200">
      <s-text color="subdued">{label}</s-text>
      <s-stack direction="inline" gap="small-200" alignItems="center">
        {value ? <s-text>{value}</s-text> : null}
        {badge ? <s-badge tone={badge.tone as "neutral"}>{badge.text}</s-badge> : null}
      </s-stack>
    </s-stack>
  );
}

const AVS_TEXT: Record<string, string> = {
  Y: "address and ZIP match", X: "address and ZIP match", D: "address and ZIP match", F: "address and ZIP match", M: "address and ZIP match",
  A: "address matches, ZIP doesn't", B: "address matches, ZIP not checked", P: "ZIP matches, address not checked", W: "ZIP matches, address doesn't", Z: "ZIP matches, address doesn't",
  N: "no match", C: "no match",
};

function OrderFacts({ s, reason }: { s: OrderSnapshot; reason: string }) {
  const name = [s.customer?.firstName, s.customer?.lastName].filter(Boolean).join(" ");
  const fulfilment = s.fulfillments.find((f) => f.status !== "CANCELLED");
  const refunded = s.refunds.reduce((sum, r) => sum + r.amountCents, 0);
  const trackingUrl = safeHttpUrl(fulfilment?.trackingUrl);
  return (
    <s-section heading="Evidence pack">
      <s-stack gap="small-200">
        <Row label="Order" value={`${s.orderName} · ${formatDate(s.createdAt)}`} />
        <Row label="Total" value={formatMoney(s.totalCents, s.currencyCode)} />
        {s.customer ? (
          <Row
            label="Customer"
            value={`${name || "Unnamed"} · ${s.customer.ordersCount} order${s.customer.ordersCount === 1 ? "" : "s"}`}
          />
        ) : (
          <Row label="Customer" value="Guest checkout" />
        )}
        <Row label="Card" value={[s.payment.cardBrand, s.payment.last4 ? `•••• ${s.payment.last4}` : null].filter(Boolean).join(" ") || "Unknown"} />
        <Row label="AVS" value={s.payment.avsResultCode ? `${s.payment.avsResultCode}: ${AVS_TEXT[s.payment.avsResultCode] ?? "other"}` : "Not checked"} />
        <Row label="CVV" value={s.payment.cvvResultCode === "M" ? "Match" : s.payment.cvvResultCode === "N" ? "No match" : "Not checked"} />
        {s.payment.browserIp ? <Row label="IP" value={s.payment.browserIp} /> : null}
        <Row
          label="Shipping"
          value={
            fulfilment
              ? `${fulfilment.trackingCompany ?? "Carrier"}${fulfilment.deliveredAt ? `, delivered ${formatDate(fulfilment.deliveredAt)}` : `, ${(fulfilment.displayStatus ?? fulfilment.status).toLowerCase().replace(/_/g, " ")}`}`
              : "Not fulfilled"
          }
        />
        {trackingUrl ? (
          <s-link href={trackingUrl} target="_blank">
            {`Tracking ${fulfilment?.trackingNumber ?? ""}`}
          </s-link>
        ) : null}
        {refunded ? <Row label="Refunded" value={formatMoney(refunded, s.currencyCode)} /> : null}
        <ExtraFacts s={s} reason={reason} />
        <s-divider />
        <s-text color="subdued">Items</s-text>
        {s.lineItems.map((li, i) => (
          <s-text key={i}>{`${li.quantity} × ${li.title}${li.variantTitle ? ` (${li.variantTitle})` : ""}`}</s-text>
        ))}
      </s-stack>
    </s-section>
  );
}

const RISK_TEXT: Record<string, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", NONE: "No result", PENDING: "Pending" };

/** The optional parts of the pack. Each row shows only when the pack has that data. */
function ExtraFacts({ s, reason }: { s: OrderSnapshot; reason: string }) {
  const h = s.customerHistory;
  // Returns only matter to these reasons; elsewhere their absence is noise.
  const returnsMatter = reason === "PRODUCT_UNACCEPTABLE" || reason === "CREDIT_NOT_PROCESSED";
  const unavailable = (s.unavailable ?? []).filter((part) => returnsMatter || part !== "returns");
  const comments = (s.timeline ?? []).filter((e) => e.kind === "comment");
  const openReturn = s.returns?.find((r) => r.status === "REQUESTED" || r.status === "OPEN");
  return (
    <>
      {s.customer?.createdAt ? <Row label="Customer since" value={formatDate(s.customer.createdAt)} /> : null}
      {h ? (
        <Row
          label="Earlier orders"
          value={`${h.priorGoodOrders} paid & fulfilled${h.priorDisputed ? `, ${h.priorDisputed} disputed` : ""}`}
        />
      ) : null}
      {s.risk ? <Row label="Shopify risk" value={RISK_TEXT[s.risk.level ?? "NONE"] ?? s.risk.level ?? "No result"} /> : null}
      {s.discountCodes?.length ? <Row label="Discount" value={s.discountCodes.join(", ")} /> : null}
      {s.edited ? <Row label="Edited" value="Changed after it was placed" /> : null}
      {s.cancelledAt ? <Row label="Cancelled" value={formatDate(s.cancelledAt)} /> : null}
      {s.returns ? (
        <Row label="Returns" value={s.returns.length ? `${s.returns.length}${openReturn ? ", one open" : ""}` : "None requested"} />
      ) : null}
      {comments.length ? <Row label="Timeline comments" value={String(comments.length)} /> : null}
      {s.note ? <s-text color="subdued">{`Order note: ${s.note}`}</s-text> : null}
      {unavailable.length ? (
        <s-text color="subdued">{`Not available from Shopify: ${unavailable.join(", ")}.`}</s-text>
      ) : null}
    </>
  );
}
