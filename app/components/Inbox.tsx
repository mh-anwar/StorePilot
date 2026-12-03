// Dispute inbox: the numbers that matter at the top, then every dispute
// sorted by deadline.

import { useEffect, useRef, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import type { ActionResult } from "../lib/action-result";
import { deadlineLabel } from "../lib/disputes/deadline";
import { INBOX_TAB_LABEL, inboxHref, type InboxTab } from "../lib/disputes/inbox-query";
import type { DashboardStats, InboxRow } from "../lib/disputes/views.server";
import { moneyWithOthers } from "../lib/disputes/money";
import { monthLabel } from "../lib/disputes/stats";
import { setupGuide, type SetupInput } from "../lib/onboarding";
import { Flash } from "./Flash";
import { SetupGuide } from "./SetupGuide";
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
  activity: Array<{ id: string; kind: string; message: string; disputeId: string | null; createdAt: string }>;
  setup: SetupInput;
  askForReview: boolean;
  isDemo: boolean;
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

  return (
    <s-page heading="Disputes" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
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
        {guide.visible ? <SetupGuide guide={guide} /> : null}
        {stats.unanswered > 0 && stats.open > 0 ? (
          <s-banner tone="info" heading={`${moneyWithOthers(stats.unansweredCents, cur, stats.other.unanswered)} was lost to disputes nobody answered`}>
            {`${stats.unanswered} past dispute${stats.unanswered === 1 ? "" : "s"} closed as lost without a response. `}
            The open ones below each show their deadline and how strong your evidence is, so they don't have to go the same way.
          </s-banner>
        ) : null}
        {stats.overdue > 0 ? (
          <s-banner
            tone="critical"
            heading={`${stats.overdue} dispute${stats.overdue === 1 ? " is" : "s are"} past the evidence deadline`}
          >
            Shopify no longer accepts a response for {stats.overdue === 1 ? "it" : "them"} and will close{" "}
            {stats.overdue === 1 ? "it" : "them"} as lost. Sync from Shopify to update the status here.
          </s-banner>
        ) : null}
        {stats.dueToday > 0 ? (
          <s-banner
            tone="critical"
            heading={`${stats.dueToday} dispute${stats.dueToday === 1 ? "" : "s"} due in the next 24 hours`}
          >
            {`Submit a response or accept ${stats.dueToday === 1 ? "it" : "them"} today. Shopify closes a dispute as lost if no evidence arrives by the deadline.`}
          </s-banner>
        ) : stats.dueSoon > 0 ? (
          <s-banner tone="warning" heading={`${stats.dueSoon} dispute${stats.dueSoon === 1 ? "" : "s"} due in the next 3 days`}>
            Shopify closes a dispute as lost if no evidence arrives by the deadline.
          </s-banner>
        ) : null}

        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          <Stat
            label="Needs response"
            value={String(stats.open)}
            detail={`${moneyWithOthers(stats.atStakeCents, cur, stats.other.atStake)} at stake`}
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
            detail={`${stats.won} won, ${stats.lost} lost`}
          />
          <Stat
            label={`${stats.plan.label} plan`}
            value={stats.plan.packsLimit === null ? "Unlimited" : `${stats.plan.packsLeft} left`}
            detail={
              stats.plan.packsLimit === null
                ? `${stats.plan.packsUsed} packs this month`
                : `${stats.plan.packsUsed} of ${stats.plan.packsLimit} packs used this month`
            }
          />
        </s-grid>

        <s-section padding="none" accessibilityLabel="Disputes">
          <s-box padding="base">
            <s-stack gap="small-200">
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
                      ? "When a customer files a chargeback, it shows up here within seconds with the deadline, an evidence pack and a drafted response. You only have to read it and press submit."
                      : tab === "open"
                        ? "New Shopify Payments disputes show up here the moment Shopify opens them."
                        : "Try another filter, or sync from Shopify."}
                </s-paragraph>
                {q && tab !== "all" ? (
                  <s-button href={inboxHref(base, { tab: "all", q })}>Search all disputes</s-button>
                ) : null}
                {noDisputesYet && !data.isDemo ? (
                  <s-button href="/demo" target="_blank">
                    See a sample dispute
                  </s-button>
                ) : null}
              </s-stack>
            </s-box>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Order</s-table-header>
                <s-table-header>Reason</s-table-header>
                <s-table-header format="currency">Amount</s-table-header>
                <s-table-header>Deadline</s-table-header>
                <s-table-header>Evidence</s-table-header>
                <s-table-header listSlot="secondary">Status</s-table-header>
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
                      <s-table-cell>
                        <s-badge tone={STATUS_TONE[r.status]}>
                          {r.decision === "ACCEPT" && r.status === "NEEDS_RESPONSE" ? "Accepting" : STATUS_LABEL[r.status] ?? r.status}
                        </s-badge>
                      </s-table-cell>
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

/** Win rate and money recovered by month and by reason code. */
function Results({ stats }: { stats: DashboardStats }) {
  const cur = stats.currencyCode;
  const rate = (r: number | null) => (r === null ? "–" : `${r}%`);
  const decided = stats.byReason.filter((b) => b.won + b.lost > 0);
  const mixed = stats.byMonth.some((m) => m.recoveredOther.length) || stats.byReason.some((b) => b.recoveredOther.length);
  return (
    <s-section heading="Results">
      <s-stack gap="base">
        <s-paragraph color="subdued">
          Disputes the bank decided, counted in the month they closed. Win rate is won out of won plus lost; accepted
          and refunded disputes aren&apos;t counted.
          {mixed ? ` Amounts are in ${cur}; disputes in other currencies are listed after a "+", not converted.` : ""}
        </s-paragraph>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Month</s-table-header>
            <s-table-header format="numeric">Opened</s-table-header>
            <s-table-header format="numeric">Won</s-table-header>
            <s-table-header format="numeric">Lost</s-table-header>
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
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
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
      setError(`${e instanceof Error ? e.message : "Something went wrong."} Try again in a moment.`);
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

export function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
