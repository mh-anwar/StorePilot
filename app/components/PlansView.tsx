import { useState } from "react";
import { useFetcher } from "react-router";
import type { ActionResult } from "../lib/action-result";
import { hasAllReminders, nextPeriodStart, packsRemaining, PLANS, TRIAL_DAYS, type PlanKey } from "../lib/billing/plans";
import { totalParts, type CurrencyAmount } from "../lib/disputes/money";
import type { PlansRecord } from "../lib/disputes/views.server";
import { Flash } from "./Flash";

export interface PlansData {
  current: PlanKey;
  packsUsed: number;
  testMode: boolean;
  isDemo: boolean;
  record?: PlansRecord;
  /** Trial days a new paid subscription would get (0 once the store's trial is used). Default: the full trial. */
  trialDays?: number;
  /** Shopify billing couldn't be reached; `current` is the last known plan. */
  billingUnavailable?: boolean;
  /** After Shopify's approval page: whether the plan change went through. */
  notice?: { tone: "success" | "warning"; text: string } | null;
}

/** "2 of 3 evidence packs used this month; the allowance resets on January 1 (UTC)." */
export function packsLine(current: PlanKey, used: number, now = new Date()): string {
  const plan = PLANS[current];
  const packs = (n: number) => `${n} evidence pack${n === 1 ? "" : "s"}`;
  if (!Number.isFinite(plan.packsPerMonth)) return `${packs(used)} built this month. ${plan.label} has no monthly limit.`;
  const reset = nextPeriodStart(now).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  return `${used} of ${packs(plan.packsPerMonth)} used this month, ${packsRemaining(plan, used)} left. The allowance resets on ${reset} (UTC).`;
}

/** What a paid merchant gives up by moving to Free, in this month's numbers. */
export function downgradeLosses(current: PlanKey, used: number): string[] {
  const from = PLANS[current];
  const free = PLANS.free;
  const left = packsRemaining(free, used);
  const lines = [
    `${free.packsPerMonth} evidence packs a month instead of ${Number.isFinite(from.packsPerMonth) ? from.packsPerMonth : "unlimited"}. You've built ${used} this month, so ${left === 0 ? "none are" : `${left} ${left === 1 ? "is" : "are"}`} left until the 1st.`,
  ];
  if (from.aiDrafts && !free.aiDrafts) lines.push("New drafts use StorePilot's template instead of Claude.");
  if (from.autoDraft) lines.push("Disputes are no longer drafted as soon as they arrive.");
  if (hasAllReminders(from) && !hasAllReminders(free)) lines.push("No more reminder emails 7 and 3 days before a deadline.");
  if (from.insights && !free.insights) lines.push("Prevention insights go back to a preview.");
  return lines;
}

function trialLine(days: number): string | null {
  if (days <= 0) return null;
  return days >= TRIAL_DAYS ? `${TRIAL_DAYS}-day free trial` : `${days} day${days === 1 ? "" : "s"} left of your free trial`;
}

/** One line in the store's own numbers on why a plan pays for itself, or null. */
export function recordLine(r: PlansRecord | undefined): string | null {
  if (!r) return null;
  // Amounts are in the shop's currency; other currencies are named, not added in.
  const money = (cents: number, other: CurrencyAmount[] | undefined) => {
    const t = totalParts(cents, r.currencyCode, other);
    return { amount: t.amount, plus: t.plus ? ` (${t.plus})` : "" };
  };
  const parts: string[] = [];
  if (r.open) {
    const m = money(r.atStakeCents, r.other?.atStake);
    parts.push(`${m.amount} is at stake in ${r.open} open dispute${r.open === 1 ? "" : "s"}${m.plus}`);
  }
  if (r.unanswered) {
    const m = money(r.unansweredCents, r.other?.unanswered);
    parts.push(`${m.amount} was lost to disputes nobody answered${m.plus}`);
  }
  if (r.won) {
    const m = money(r.recoveredCents, r.other?.recovered);
    parts.push(`you have won back ${m.amount} in disputes${m.plus}`);
  }
  if (!parts.length) return null;
  const line = parts.join("; ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
}

const ORDER: PlanKey[] = ["free", "growth", "pro"];

export function PlansView({ data, base }: { data: PlansData; base: string }) {
  const fetcher = useFetcher<ActionResult>();
  const busy = fetcher.state !== "idle";
  const pendingPlan = fetcher.formData?.get("plan");
  const [confirmFree, setConfirmFree] = useState(false);
  const trial = trialLine(data.trialDays ?? TRIAL_DAYS);

  return (
    <s-page heading="Plans">
      <s-link slot="breadcrumb-actions" href={base}>
        Disputes
      </s-link>
      <s-stack gap="base">
        <Flash result={fetcher.data} />
        {data.notice && !fetcher.data ? <s-banner tone={data.notice.tone}>{data.notice.text}</s-banner> : null}
        {data.billingUnavailable ? (
          <s-banner tone="warning">
            We couldn&apos;t reach Shopify billing just now, so this shows your last known plan. Reload the page in a
            moment to check it.
          </s-banner>
        ) : null}
        {confirmFree ? (
          <s-banner tone="warning" heading={`Move from ${PLANS[data.current].label} to Free?`}>
            <s-stack gap="small-200">
              <s-paragraph>Your paid subscription is cancelled now, and Shopify credits the unused part of this month. On Free:</s-paragraph>
              <s-unordered-list>
                {downgradeLosses(data.current, data.packsUsed).map((line) => (
                  <s-list-item key={line}>{line}</s-list-item>
                ))}
              </s-unordered-list>
              <s-stack direction="inline" gap="small-200">
                <s-button
                  tone="critical"
                  loading={(busy && pendingPlan === "free") || undefined}
                  onClick={() => {
                    setConfirmFree(false);
                    fetcher.submit({ plan: "free" }, { method: "post" });
                  }}
                >
                  Downgrade to Free
                </s-button>
                <s-button variant="tertiary" onClick={() => setConfirmFree(false)}>
                  {`Keep ${PLANS[data.current].label}`}
                </s-button>
              </s-stack>
            </s-stack>
          </s-banner>
        ) : null}
        <s-paragraph>
          A flat monthly price. You keep 100% of every dispute you win; StorePilot never takes a cut of recovered
          funds.
        </s-paragraph>
        {recordLine(data.record) ? (
          <s-banner tone="info" heading="Your store so far">
            {recordLine(data.record)}
          </s-banner>
        ) : null}
        {data.testMode && !data.isDemo ? (
          <s-banner tone="info">Billing is in test mode: approving a plan won&apos;t charge the store.</s-banner>
        ) : null}
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
          {ORDER.map((key) => {
            const plan = PLANS[key];
            const current = key === data.current;
            return (
              <s-section key={key} heading={plan.label}>
                <s-stack gap="base">
                  <s-heading>{plan.priceUsd === 0 ? "$0" :`$${plan.priceUsd} / month`}</s-heading>
                  {plan.priceUsd && trial && !current ? <s-text color="subdued">{trial}</s-text> : null}
                  <s-unordered-list>
                    {plan.features.map((f) => (
                      <s-list-item key={f}>{f}</s-list-item>
                    ))}
                  </s-unordered-list>
                  {current ? (
                    <s-badge tone="success">Current plan</s-badge>
                  ) : (
                    <s-button
                      variant={key === "free" ? "secondary" : "primary"}
                      loading={(busy && pendingPlan === key) || undefined}
                      onClick={() =>
                        // Moving to Free cancels the subscription at once: say what goes first.
                        key === "free" ? setConfirmFree(true) : fetcher.submit({ plan: key }, { method: "post" })
                      }
                    >
                      {key === "free" ? "Downgrade to Free" : `Choose ${plan.label}`}
                    </s-button>
                  )}
                </s-stack>
              </s-section>
            );
          })}
        </s-grid>
        <s-text color="subdued">{packsLine(data.current, data.packsUsed)}</s-text>
      </s-stack>
    </s-page>
  );
}
