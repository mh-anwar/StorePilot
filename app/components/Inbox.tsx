// Dispute inbox: the numbers that matter at the top, then every dispute
// sorted by deadline.

import { useEffect, useRef, useState } from "react";
import { useFetcher, useNavigate, useRevalidator } from "react-router";
import type { ActionResult } from "../lib/action-result";
import { deadlineLabel } from "../lib/disputes/deadline";
import { INBOX_TAB_LABEL, inboxHref, type InboxTab } from "../lib/disputes/inbox-query";
import type { DashboardStats, FirstDispute, InboxRow } from "../lib/disputes/views.server";
import { moneyWithOthers } from "../lib/disputes/money";
import { monthLabel } from "../lib/disputes/stats";
import { inboxBanner, setupGuide, type SetupInput } from "../lib/onboarding";
import { Flash } from "./Flash";
import { SetupGuide } from "./SetupGuide";
import { PracticeLink } from "./PracticeLink";
import {
  formatMoney,
  RECOMMENDATION_LABEL,
  RECOMMENDATION_TONE,
  scoreTone,
  STATUS_LABEL,
  STATUS_TONE,
  timeAgo,
} from "./format";

export interface InboxData {
  shopName: string;
  tab: InboxTab;
  q: string;
  stats: DashboardStats;
  rows: InboxRow[];
  /** The list stopped at its cap; total is the tab's size (null when searching). */
  capped?: { total: number | null } | null;
  activity: Array<{ id: string; kind: string; message: string; disputeId: string | null; createdAt: string }>;
  setup: SetupInput;
  firstDispute: FirstDispute | null;
  askForReview: boolean;
  bulk: BulkSummary;
  /** Pro with auto-draft on: new disputes arrive with a pack and a draft. */
  autoDraft?: boolean;
  isDemo: boolean;
}

export interface BulkSummary {
  prepareCount: number;
  /** Open disputes without a response that this month's packs don't cover, and the plan that would. */
  needUpgrade?: number;
  nextPlan?: string;
  acceptSmallCount: number;
  minFightAmountCents: number;
  currencyCode: string;
  preparingIds: string[];
  /** Background prepares that gave up, with the reason to show on the row. */
  failed?: Array<{ disputeId: string; reason: string }>;
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "critical" | "success" }) {
  return (
    <s-box padding="base" background="base" border="base" borderRadius="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-text tone={tone} fontSize="large-100" fontWeight="bold" fontVariantNumeric="tabular-nums">
          {value}
        </s-text>
        {detail ? <s-text color="subdued">{detail}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

export function Inbox({ data, base }: { data: InboxData; base: string }) {
  const fetcher = useFetcher<ActionResult>();
  const { stats, rows, tab, q } = data;
  const navigate = useNavigate();
  const [search, setSearch] = useState(q);
  // Back/forward or a tab link changed the query: show it in the box.
  const [shownQ, setShownQ] = useState(q);
  if (q !== shownQ) {
    setShownQ(q);
    setSearch(q);
  }
  const runSearch = (value: string) => {
    if (value.trim() !== q) navigate(inboxHref(base, { tab, q: value }));
  };
  const cur = stats.currencyCode;
  const syncing = fetcher.state !== "idle" && fetcher.formData?.get("intent") === "sync";
  const guide = setupGuide(data.setup, base);
  const csv = useCsvDownload(`${base}/disputes.csv`);
  useReviewRequest(data.askForReview);
  const noDisputesYet = stats.total === 0 && tab === "open" && !q;
  // On "Needs response" every row has the same status; the column is noise there.
  const showStatus = tab !== "open";
  const banner = inboxBanner(stats);
  const free = stats.plan.key === "free" && stats.plan.packsLimit !== null;
  const preparing = new Set(data.bulk.preparingIds);
  const failed = new Map((data.bulk.failed ?? []).map((f) => [f.disputeId, f.reason]));
  useRefreshWhilePreparing(preparing.size > 0);

  return (
    <s-page heading="Disputes" inlineSize="large">
      {/* New disputes arrive by webhook; a manual sync is the exception, not the page's main job. */}
      <s-button
        slot="secondary-actions"
        loading={(syncing) || undefined}
        onClick={() => fetcher.submit({ intent: "sync" }, { method: "post" })}
      >
        Sync from Shopify
      </s-button>
      <s-button slot="secondary-actions" href={`${base}/settings`}>
        Settings
      </s-button>
      {stats.total > 0 ? (
        <s-button slot="secondary-actions" icon="export" loading={csv.busy || undefined} onClick={csv.download}>
          Export CSV
        </s-button>
      ) : null}
      {guide.restorable ? (
        <s-button slot="secondary-actions" onClick={() => fetcher.submit({ intent: "show_setup" }, { method: "post" })}>
          Setup guide
        </s-button>
      ) : null}

      <s-stack gap="base">
        <Flash result={fetcher.data} />
        {csv.error ? (
          <s-banner tone="critical" heading="The export didn't download">
            {csv.error}
          </s-banner>
        ) : null}
        {data.firstDispute && tab === "open" && !q ? (
          <AnswerFirst
            d={data.firstDispute}
            base={base}
            outOfPacks={stats.plan.packsLeft === 0}
            free={free}
            preparing={preparing.has(data.firstDispute.id)}
            failedReason={failed.get(data.firstDispute.id) ?? null}
          />
        ) : null}
        {banner === "dueToday" ? (
          <s-banner
            tone="critical"
            heading={`${stats.dueToday} dispute${stats.dueToday === 1 ? "" : "s"} due in the next 24 hours`}
          >
            {`Submit a response or accept ${stats.dueToday === 1 ? "it" : "them"} today. Shopify closes a dispute as lost if no evidence arrives by the deadline.`}
          </s-banner>
        ) : banner === "dueSoon" ? (
          <s-banner tone="warning" heading={`${stats.dueSoon} dispute${stats.dueSoon === 1 ? "" : "s"} due in the next 3 days`}>
            Shopify closes a dispute as lost if no evidence arrives by the deadline.
          </s-banner>
        ) : banner === "overdue" ? (
          <s-banner
            tone="critical"
            heading={`${stats.overdue} dispute${stats.overdue === 1 ? " is" : "s are"} past the evidence deadline`}
          >
            Shopify no longer accepts a response for {stats.overdue === 1 ? "it" : "them"} and will close{" "}
            {stats.overdue === 1 ? "it" : "them"} as lost. Sync from Shopify to update the status here.
          </s-banner>
        ) : banner === "unanswered" ? (
          <s-banner tone="info" heading={`${moneyWithOthers(stats.unansweredCents, cur, stats.other.unanswered)} was lost to disputes nobody answered`}>
            {`${stats.unanswered} past dispute${stats.unanswered === 1 ? "" : "s"} closed as lost without a response. `}
            The open ones below each show their deadline and how strong your evidence is, so they don&apos;t have to go the same way.
          </s-banner>
        ) : null}
        {failed.size ? (
          <s-banner tone="warning" heading={`StorePilot couldn't prepare ${failed.size} dispute${failed.size === 1 ? "" : "s"}`}>
            Each one is marked below with the reason. Open it to prepare it yourself, or to answer it without an evidence pack.
          </s-banner>
        ) : null}
        {guide.visible ? <SetupGuide guide={guide} practice={base === "/app"} /> : null}

        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          <Stat
            label="Needs response"
            value={String(stats.open)}
            detail={`${moneyWithOthers(stats.atStakeCents, cur, stats.other.atStake)} at stake${notCounted(stats)}`}
            tone={stats.dueSoon ? "critical" : undefined}
          />
          <Stat label="Recovered" value={moneyWithOthers(stats.recoveredCents, cur, stats.other.recovered)} detail={`${stats.won} won`} tone="success" />
          {stats.unanswered > 0 ? (
            <Stat
              label="Lost without a response"
              value={moneyWithOthers(stats.unansweredCents, cur, stats.other.unanswered)}
              detail={`${stats.unanswered} dispute${stats.unanswered === 1 ? "" : "s"} expired unanswered`}
              tone="critical"
            />
          ) : null}
          <Stat
            label="Win rate"
            value={stats.winRate === null ? "–" : `${stats.winRate}%`}
            detail={`${stats.answeredWon} won, ${stats.answeredLost} lost of the ones answered`}
          />
          {free ? (
            <Stat
              label="Disputes you can prepare this month"
              value={`${stats.plan.packsLeft} of ${stats.plan.packsLimit}`}
              detail="Free plan"
            />
          ) : (
            <Stat
              label={`${stats.plan.label} plan`}
              value={stats.plan.packsLimit === null ? "Unlimited" : `${stats.plan.packsLeft} left`}
              detail={
                stats.plan.packsLimit === null
                  ? `${stats.plan.packsUsed} packs this month`
                  : `${stats.plan.packsUsed} of ${stats.plan.packsLimit} packs used this month`
              }
            />
          )}
        </s-grid>

        <s-section padding="none" accessibilityLabel="Disputes">
          <s-box padding="base">
            <s-stack gap="small-200">
              {tab === "open" && !q && stats.open >= 2 ? <BulkBar bulk={data.bulk} base={base} /> : null}
              <s-stack direction="inline" gap="small-200">
                {(Object.keys(INBOX_TAB_LABEL) as InboxTab[]).map((t) => (
                  <s-button key={t} href={inboxHref(base, { tab: t, q })} variant={t === tab ? "primary" : "secondary"}>
                    {INBOX_TAB_LABEL[t]}
                  </s-button>
                ))}
              </s-stack>
              <s-search-field
                label="Search disputes"
                labelAccessibilityVisibility="exclusive"
                placeholder="Search by order number, customer name or email"
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
                onChange={(e) => runSearch(e.currentTarget.value)}
              />
              {q ? (
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-text color="subdued">{`${rows.length} result${rows.length === 1 ? "" : "s"} for "${q}"`}</s-text>
                  <s-link href={inboxHref(base, { tab })}>Clear search</s-link>
                </s-stack>
              ) : null}
            </s-stack>
          </s-box>
          {data.capped ? (
            <s-box paddingInline="base" paddingBlockEnd="base">
              <s-text color="subdued">
                {data.capped.total === null
                  ? `Showing the first ${rows.length} matches. Add another word to narrow the search, or use Export CSV.`
                  : `Showing the latest ${rows.length} of ${data.capped.total}. Search to find an older one, or use Export CSV for all of them.`}
              </s-text>
            </s-box>
          ) : null}
          {rows.length === 0 ? (
            <s-box padding="large-200">
              <s-stack alignItems="center" gap="small-200">
                <s-heading>
                  {q
                    ? "No disputes match your search"
                    : noDisputesYet
                      ? "No disputes yet. That's good."
                      : tab === "open"
                        ? "Nothing needs a response"
                        : "No disputes here"}
                </s-heading>
                <s-paragraph color="subdued">
                  {q
                    ? tab === "all"
                      ? "Search looks at order numbers, and at customer names and emails once an evidence pack is built."
                      : "Search looks at order numbers, and at customer names and emails once an evidence pack is built. Try the All filter."
                    : noDisputesYet
                      ? data.autoDraft
                        ? "When a customer files a chargeback, it shows up here within seconds with the deadline, an evidence pack and a drafted response. You only have to read it and press submit."
                        : "When a customer files a chargeback, it shows up here within seconds with its deadline. One click gathers the evidence and drafts the response; you read it and press submit."
                      : tab === "open"
                        ? "New Shopify Payments disputes show up here the moment Shopify opens them."
                        : "Try another filter, or sync from Shopify."}
                </s-paragraph>
                {q && tab !== "all" ? (
                  <s-button href={inboxHref(base, { tab: "all", q })}>Search all disputes</s-button>
                ) : null}
                {noDisputesYet && base === "/app" ? <PracticeLink variant="primary" /> : null}
              </s-stack>
            </s-box>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Order</s-table-header>
                <s-table-header>Reason</s-table-header>
                <s-table-header format="currency">Amount</s-table-header>
                <s-table-header listSlot={showStatus ? undefined : "secondary"}>Deadline</s-table-header>
                <s-table-header>Evidence</s-table-header>
                {showStatus ? <s-table-header listSlot="secondary">Status</s-table-header> : null}
              </s-table-header-row>
              <s-table-body>
                {rows.map((r) => {
                  const due = deadlineLabel(r.hoursLeft);
                  const urgent = r.decision !== "ACCEPT" && (due.state === "today" || due.state === "overdue");
                  return (
                    <s-table-row key={r.id} clickDelegate={`dispute-${r.id}`}>
                      <s-table-cell>
                        <s-link id={`dispute-${r.id}`} href={`${base}/disputes/${r.id}`}>
                          {r.orderName ?? "No order"}
                        </s-link>
                        {r.type === "INQUIRY" ? <s-badge tone="info">Inquiry</s-badge> : null}
                        {!showStatus && r.decision === "ACCEPT" ? <s-badge tone="neutral">Accepting</s-badge> : null}
                        {preparing.has(r.id) ? <s-badge tone="info">Preparing…</s-badge> : null}
                        {!preparing.has(r.id) && failed.has(r.id) ? (
                          <>
                            <s-badge tone="warning">Couldn&apos;t prepare</s-badge>
                            <s-text color="subdued">{failed.get(r.id)}</s-text>
                          </>
                        ) : null}
                      </s-table-cell>
                      <s-table-cell>{capitalize(r.reasonLabel)}</s-table-cell>
                      <s-table-cell>{formatMoney(r.amountCents, r.currencyCode)}</s-table-cell>
                      <s-table-cell>
                        {r.status !== "NEEDS_RESPONSE" ? (
                          <s-text color="subdued">–</s-text>
                        ) : r.decision === "ACCEPT" ? (
                          <s-badge tone="neutral">{due.text}</s-badge>
                        ) : (
                          <s-badge tone={due.tone} icon={urgent ? "alert-triangle" : undefined}>
                            {due.text}
                          </s-badge>
                        )}
                        {r.dueBy ? <s-text color="subdued">{` by ${r.dueBy}`}</s-text> : null}
                      </s-table-cell>
                      <s-table-cell>
                        {r.score === null ? (
                          <s-text color="subdued">Not built</s-text>
                        ) : (
                          <s-stack direction="inline" gap="small-200">
                            <s-badge tone={scoreTone(r.score)}>{`${r.score}/100`}</s-badge>
                            {r.recommendation ? (
                              <s-badge tone={RECOMMENDATION_TONE[r.recommendation]}>
                                {RECOMMENDATION_LABEL[r.recommendation]}
                              </s-badge>
                            ) : null}
                          </s-stack>
                        )}
                      </s-table-cell>
                      {showStatus ? (
                        <s-table-cell>
                          <s-badge tone={STATUS_TONE[r.status]}>
                            {r.decision === "ACCEPT" && r.status === "NEEDS_RESPONSE" ? "Accepting" : STATUS_LABEL[r.status] ?? r.status}
                          </s-badge>
                        </s-table-cell>
                      ) : null}
                    </s-table-row>
                  );
                })}
              </s-table-body>
            </s-table>
          )}
        </s-section>

        {stats.won + stats.lost > 0 ? <Results stats={stats} /> : null}

        {data.activity.length ? (
          <s-section heading="Recent activity">
            <s-stack gap="small-200">
              {data.activity.map((a) => (
                <s-stack key={a.id} direction="inline" gap="small-200" justifyContent="space-between">
                  {a.disputeId ? (
                    <s-link href={`${base}/disputes/${a.disputeId}`}>{a.message}</s-link>
                  ) : (
                    <s-text>{a.message}</s-text>
                  )}
                  <s-text color="subdued"><span suppressHydrationWarning>{timeAgo(a.createdAt)}</span></s-text>
                </s-stack>
              ))}
            </s-stack>
          </s-section>
        ) : null}
      </s-stack>
    </s-page>
  );
}

/**
 * One click for a backlog: "Prepare all" queues a pack and a draft for every
 * open dispute that has none (nearest deadline first, within the plan's
 * packs), and "Accept small ones" marks the weak, under-minimum disputes as
 * accepted after a confirm. Accepting is local: nothing goes to Shopify.
 */
function BulkBar({ bulk, base }: { bulk: BulkSummary; base: string }) {
  const prep = useFetcher<ActionResult>();
  const accept = useFetcher<ActionResult>();
  const [confirming, setConfirming] = useState(false);
  const preparingAll = prep.state !== "idle";
  const accepting = accept.state !== "idle";
  const n = bulk.acceptSmallCount;
  const short = bulk.needUpgrade ?? 0;
  if (!bulk.prepareCount && !short && !n && !prep.data && !accept.data) return null;
  const minimum = formatMoney(bulk.minFightAmountCents, bulk.currencyCode);
  return (
    <s-stack gap="small-200">
      <Flash result={prep.data} base={base} />
      <Flash result={accept.data} />
      {confirming && n ? (
        <s-box padding="small" background="subdued" borderRadius="base">
          <s-stack gap="small-200">
            <s-text>
              {`Accept ${n} dispute${n === 1 ? "" : "s"} under ${minimum} that StorePilot recommends accepting? They won't get a response and will close as lost when the deadline passes. Nothing is sent to Shopify now, and you can change any of them until the deadline.`}
            </s-text>
            <s-stack direction="inline" gap="small-200">
              <s-button
                variant="primary"
                tone="critical"
                loading={accepting || undefined}
                onClick={() => {
                  accept.submit({ intent: "accept_small" }, { method: "post" });
                  setConfirming(false);
                }}
              >
                {`Accept ${n}`}
              </s-button>
              <s-button onClick={() => setConfirming(false)}>Cancel</s-button>
            </s-stack>
          </s-stack>
        </s-box>
      ) : (
        <s-stack direction="inline" gap="small-200" alignItems="center">
          {bulk.prepareCount ? (
            <s-button
              loading={preparingAll || undefined}
              onClick={() => prep.submit({ intent: "prepare_all" }, { method: "post" })}
            >
              {`Prepare all (${bulk.prepareCount})`}
            </s-button>
          ) : null}
          {short ? (
            <s-text color="subdued">
              {`${short} more need${short === 1 ? "s" : ""} ${bulk.nextPlan ?? "a bigger plan"}: this month's evidence packs are used up. `}
              <s-link href={`${base}/billing`}>See plans</s-link>
            </s-text>
          ) : null}
          {n ? (
            <s-button loading={accepting || undefined} onClick={() => setConfirming(true)}>
              {`Accept ${n} small one${n === 1 ? "" : "s"}`}
            </s-button>
          ) : null}
        </s-stack>
      )}
    </s-stack>
  );
}

/**
 * While prepare jobs run in the background, reload the inbox so rows update:
 * every 4 seconds for the first minute, then every 15, and not at all after
 * 15 minutes (a stuck queue must not reload the page forever).
 */
function useRefreshWhilePreparing(active: boolean) {
  const { revalidate, state } = useRevalidator();
  const since = useRef<number | null>(null);
  useEffect(() => {
    if (!active) {
      since.current = null;
      return;
    }
    if (state !== "idle") return;
    since.current ??= Date.now();
    const elapsed = Date.now() - since.current;
    if (elapsed > 15 * 60_000) return;
    const timer = setTimeout(() => void revalidate(), elapsed < 60_000 ? 4000 : 15_000);
    return () => clearTimeout(timer);
  }, [active, state, revalidate]);
}

/**
 * "Answer this one first": the open dispute with the nearest deadline, and
 * one button that gathers the evidence and drafts the response, then opens
 * the dispute so the merchant only has to read and submit.
 */
function AnswerFirst(props: {
  d: FirstDispute;
  base: string;
  outOfPacks: boolean;
  free: boolean;
  /** A background "Prepare all" job is on it right now. */
  preparing: boolean;
  /** Its last background prepare failed, and why. */
  failedReason: string | null;
}) {
  const { d, base, outOfPacks, free } = props;
  const prep = useFetcher<ActionResult>();
  const navigate = useNavigate();
  const href = `${base}/disputes/${d.id}`;
  const done = prep.data?.ok === true;
  useEffect(() => {
    if (done) navigate(href);
  }, [done, href, navigate]);
  // Stays busy after success until the dispute page has loaded.
  const preparing = prep.state !== "idle" || done || props.preparing;
  const due = deadlineLabel(d.hoursLeft);
  const blocked = outOfPacks && !d.packBuilt;
  const inquiry = d.type === "INQUIRY";
  return (
    <s-section heading="Answer this one first" accessibilityLabel="Answer this one first">
      <s-stack gap="base">
        {prep.data && !prep.data.ok ? <Flash result={prep.data} base={base} /> : null}
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-text fontWeight="semibold">{d.orderName ?? "Dispute with no order"}</s-text>
          <s-text fontVariantNumeric="tabular-nums">{formatMoney(d.amountCents, d.currencyCode)}</s-text>
          <s-badge tone={due.tone} icon={due.state === "today" ? "alert-triangle" : undefined}>
            {due.text}
          </s-badge>
          {inquiry ? <s-badge tone="info">Inquiry</s-badge> : null}
        </s-stack>
        <s-paragraph>
          {inquiry
            ? `The customer's bank is asking about this charge: ${d.reasonLabel}. A good answer now often stops it from becoming a chargeback.`
            : `The customer told their bank: ${d.reasonLabel}. Answer before the deadline or Shopify closes it as lost.`}
        </s-paragraph>
        {d.score !== null && d.recommendation ? (
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-text color="subdued">Evidence</s-text>
            <s-badge tone={scoreTone(d.score)}>{`${d.score}/100`}</s-badge>
            <s-text color="subdued">We recommend</s-text>
            <s-badge tone={RECOMMENDATION_TONE[d.recommendation]}>{RECOMMENDATION_LABEL[d.recommendation]}</s-badge>
          </s-stack>
        ) : null}
        {props.failedReason && !props.preparing ? (
          <s-paragraph tone="caution">{`StorePilot couldn't prepare this one: ${props.failedReason}`}</s-paragraph>
        ) : null}
        {props.preparing ? (
          <s-paragraph color="subdued">StorePilot is preparing this one in the background. It opens here when it&apos;s ready.</s-paragraph>
        ) : !d.hasOrder ? (
          <s-paragraph color="subdued">Shopify didn&apos;t link this dispute to an order, so there&apos;s no evidence to gather automatically.</s-paragraph>
        ) : blocked ? (
          <s-paragraph color="subdued">
            {free
              ? "You've prepared every dispute the Free plan covers this month. Growth covers 30 a month, so you can still answer this one in time."
              : "You've used this month's evidence packs. A bigger plan lets you answer this one in time."}
          </s-paragraph>
        ) : !d.hasDraft ? (
          <s-paragraph color="subdued">
            StorePilot gathers the order, payment and shipping evidence and drafts the response. Nothing goes to the bank until you read it and press Submit.
          </s-paragraph>
        ) : null}
        <s-stack direction="inline" gap="small-200">
          {!d.hasOrder || d.hasDraft ? (
            <s-button variant="primary" href={href}>
              {d.hasDraft ? "Review response" : "Open dispute"}
            </s-button>
          ) : blocked ? (
            <>
              <s-button variant="primary" href={`${base}/billing`}>
                See plans
              </s-button>
              <s-button href={href}>Open dispute</s-button>
            </>
          ) : (
            <s-button
              variant="primary"
              loading={preparing || undefined}
              disabled={props.preparing || undefined}
              onClick={() => prep.submit({ intent: "prepare" }, { method: "post", action: href })}
            >
              {props.preparing ? "Preparing…" : "Prepare response"}
            </s-button>
          )}
        </s-stack>
      </s-stack>
    </s-section>
  );
}

/** Win rate and money recovered by month and by reason code. */
function Results({ stats }: { stats: DashboardStats }) {
  const cur = stats.currencyCode;
  const rate = (r: number | null) => (r === null ? "–" : `${r}%`);
  const decided = stats.byReason.filter((b) => b.won + b.lost + b.unanswered > 0);
  const mixed = stats.byMonth.some((m) => m.recoveredOther.length) || stats.byReason.some((b) => b.recoveredOther.length);
  return (
    <s-section heading="Results">
      <s-stack gap="base">
        <s-paragraph color="subdued">
          Disputes the bank decided, counted in the month they closed. Won, lost and win rate count disputes that got
          a response, the same as on each dispute&apos;s page; ones that expired unanswered are under No response.
          Accepted and refunded disputes aren&apos;t counted.
          {mixed ? ` Amounts are in ${cur}; disputes in other currencies are listed after a "+", not converted.` : ""}
        </s-paragraph>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Month</s-table-header>
            <s-table-header format="numeric">Opened</s-table-header>
            <s-table-header format="numeric">Won</s-table-header>
            <s-table-header format="numeric">Lost</s-table-header>
            <s-table-header format="numeric">No response</s-table-header>
            <s-table-header format="numeric">Win rate</s-table-header>
            <s-table-header format="currency" listSlot="secondary">Recovered</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {[...stats.byMonth].reverse().map((m) => (
              <s-table-row key={m.month}>
                <s-table-cell>{monthLabel(m.month)}</s-table-cell>
                <s-table-cell>{String(m.opened)}</s-table-cell>
                <s-table-cell>{String(m.won)}</s-table-cell>
                <s-table-cell>{String(m.lost)}</s-table-cell>
                <s-table-cell>{String(m.unanswered)}</s-table-cell>
                <s-table-cell>{rate(m.winRate)}</s-table-cell>
                <s-table-cell>{moneyWithOthers(m.recoveredCents, cur, m.recoveredOther)}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {decided.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Reason</s-table-header>
              <s-table-header format="numeric">Disputes</s-table-header>
              <s-table-header format="numeric">Won</s-table-header>
              <s-table-header format="numeric">Lost</s-table-header>
              <s-table-header format="numeric">No response</s-table-header>
              <s-table-header format="numeric">Win rate</s-table-header>
              <s-table-header format="currency" listSlot="secondary">Recovered</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {stats.byReason.map((b) => (
                <s-table-row key={b.reason}>
                  <s-table-cell>{capitalize(b.label)}</s-table-cell>
                  <s-table-cell>{String(b.total)}</s-table-cell>
                  <s-table-cell>{String(b.won)}</s-table-cell>
                  <s-table-cell>{String(b.lost)}</s-table-cell>
                  <s-table-cell>{String(b.unanswered)}</s-table-cell>
                  <s-table-cell>{rate(b.winRate)}</s-table-cell>
                  <s-table-cell>{moneyWithOthers(b.recoveredCents, cur, b.recoveredOther)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : null}
      </s-stack>
    </s-section>
  );
}

/**
 * Downloads every dispute as CSV. Fetched rather than linked so the request
 * carries App Bridge's session token inside Shopify admin, then saved from a
 * blob URL.
 */
function useCsvDownload(href: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(href, { headers: { Accept: "text/csv" } });
      if (!res.ok) {
        setError(
          res.status === 401 || res.status === 403
            ? "Your session with Shopify ran out. Reload the page and try again."
            : "The export couldn't be made just now. Try again in a moment.",
        );
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "storepilot-disputes.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      console.error("CSV export failed", e);
      setError("The export couldn't be downloaded. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, download: () => void download() };
}

/**
 * After a won dispute, ask Shopify to show its App Store review modal once.
 * Shopify decides whether it actually appears (rate limits, eligibility); we
 * record the attempt either way so we don't ask on every page load.
 */
function useReviewRequest(ask: boolean) {
  const recorder = useFetcher();
  const asked = useRef(false);
  useEffect(() => {
    if (!ask || asked.current) return;
    const reviews = typeof shopify === "undefined" ? undefined : shopify.reviews;
    if (!reviews) return;
    asked.current = true;
    // Let the page settle first so the modal doesn't cover the merchant's first look.
    const timer = setTimeout(() => {
      reviews
        .request()
        .catch(() => undefined)
        .finally(() => recorder.submit({ intent: "review_requested" }, { method: "post" }));
    }, 4000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
}

/** What the "Needs response" tile leaves out, so its number matches the rows below. */
function notCounted(stats: DashboardStats): string {
  const parts = [
    stats.openAccepted ? `${stats.openAccepted} accepted` : "",
    stats.overdue ? `${stats.overdue} past the deadline` : "",
  ].filter(Boolean);
  return parts.length ? ` · not counting ${parts.join(" and ")}` : "";
}

export function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
