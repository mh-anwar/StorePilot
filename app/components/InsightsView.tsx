// Prevention insights: the same page in the embedded app and the demo.
import type { InsightAction, Insights, ReasonMix } from "../lib/disputes/insights";
import { formatMoney } from "./format";

export type InsightsData =
  | { locked: false; plan: string; insights: Insights; isDemo: boolean }
  | {
      locked: true;
      plan: string;
      preview: { months: number; total: number; reasons: Array<Pick<ReasonMix, "reason" | "label" | "count">> };
      isDemo: boolean;
    };

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

function amountsText(r: ReasonMix): string {
  return r.amounts.map((a) => formatMoney(a.cents, a.currencyCode || "USD")).join(" · ");
}

function Action({ action }: { action: InsightAction | null }) {
  if (!action) return null;
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-paragraph>
        <s-text type="strong">What to change: </s-text>
        {action.text}{" "}
        <s-link href={action.href} target="_blank">
          {action.linkText}
        </s-link>
      </s-paragraph>
    </s-box>
  );
}

function Empty({ children }: { children: string }) {
  return <s-paragraph color="subdued">{children}</s-paragraph>;
}

export function InsightsView({ data, base }: { data: InsightsData; base: string }) {
  const months = data.locked ? data.preview.months : data.insights.months;
  const total = data.locked ? data.preview.total : data.insights.total;
  return (
    <s-page heading="Prevention insights">
      <s-link slot="breadcrumb-actions" href={base}>
        Disputes
      </s-link>
      <s-stack gap="base">
        <s-paragraph color="subdued">
          {`What your disputes from the last ${months} months have in common, and one thing to change for each.`}
        </s-paragraph>
        {total === 0 ? (
          <s-section>
            <s-paragraph>
              {`No disputes in the last ${months} months. `}
              <s-link href="/guides/prevent-chargebacks" target="_blank">
                How to keep it that way
              </s-link>
            </s-paragraph>
          </s-section>
        ) : data.locked ? (
          <Preview data={data} base={base} />
        ) : (
          <Full insights={data.insights} base={base} />
        )}
      </s-stack>
    </s-page>
  );
}

function Preview({ data, base }: { data: Extract<InsightsData, { locked: true }>; base: string }) {
  const { preview } = data;
  return (
    <>
      <s-section heading="Why customers dispute">
        <s-stack gap="base">
          <s-paragraph>{`${plural(preview.total, "dispute")} in the last ${preview.months} months. Most common reasons:`}</s-paragraph>
          <s-unordered-list>
            {preview.reasons.map((r) => (
              <s-list-item key={r.reason}>{`${capitalize(r.label)}: ${r.count}`}</s-list-item>
            ))}
          </s-unordered-list>
        </s-stack>
      </s-section>
      <s-banner tone="info" heading="See what to change">
        <s-stack gap="small-200">
          <s-text>
            Growth and Pro show amounts, repeat disputers, most-disputed products, where disputed orders come from, how
            long after the order disputes arrive, win rate by reason, and one prevention step for each.
          </s-text>
          <s-stack direction="inline">
            <s-button href={`${base}/billing`} variant="primary">
              Compare plans
            </s-button>
          </s-stack>
        </s-stack>
      </s-banner>
    </>
  );
}

function Full({ insights, base }: { insights: Insights; base: string }) {
  const { reasons, repeat, products, places, timing, winRates } = insights;
  const packNote =
    insights.withPack === insights.total
      ? null
      : `Only disputes with an evidence pack: ${insights.withPack} of ${insights.total}.`;
  return (
    <>
      <s-section heading="Why customers dispute">
        <s-stack gap="base">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Reason</s-table-header>
              <s-table-header format="numeric">Disputes</s-table-header>
              <s-table-header listSlot="secondary">Amount</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {reasons.rows.map((r) => (
                <s-table-row key={r.reason}>
                  <s-table-cell>{capitalize(r.label)}</s-table-cell>
                  <s-table-cell>{String(r.count)}</s-table-cell>
                  <s-table-cell>{amountsText(r)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
          <Action action={reasons.action} />
        </s-stack>
      </s-section>

      <s-section heading="Customers with more than one dispute">
        <s-stack gap="base">
          {repeat.rows.length ? (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Orders</s-table-header>
                <s-table-header format="numeric">Disputes</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {repeat.rows.map((c) => (
                  <s-table-row key={c.orders[0].disputeId}>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-200">
                        {c.orders.map((o) => (
                          <s-link key={o.disputeId} href={`${base}/disputes/${o.disputeId}`}>
                            {o.orderName}
                          </s-link>
                        ))}
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>{String(c.count)}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <Empty>No customer has disputed more than once.</Empty>
          )}
          <Action action={repeat.action} />
        </s-stack>
      </s-section>

      <s-section heading="Most-disputed products">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            {`Only disputes with an evidence pack (${insights.withPack} of ${insights.total}): that's where the order's items are stored.`}
          </s-paragraph>
          {products.rows.length ? (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Product</s-table-header>
                <s-table-header format="numeric">Disputes</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {products.rows.map((p) => (
                  <s-table-row key={p.label}>
                    <s-table-cell>{p.label}</s-table-cell>
                    <s-table-cell>{String(p.count)}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <Empty>No evidence packs yet. Build one from a dispute to see its products here.</Empty>
          )}
          <Action action={products.action} />
        </s-stack>
      </s-section>

      {places.countries.length || places.channels.length ? (
        <s-section heading="Where disputed orders come from">
          <s-stack gap="base">
            {packNote ? <s-paragraph color="subdued">{packNote}</s-paragraph> : null}
            {places.countries.length ? (
              <s-paragraph>
                <s-text type="strong">Shipping country: </s-text>
                {places.countries.map((c) => `${c.label} (${c.count})`).join(", ")}
              </s-paragraph>
            ) : null}
            {places.channels.length ? (
              <s-paragraph>
                <s-text type="strong">Sales channel: </s-text>
                {places.channels.map((c) => `${c.label} (${c.count})`).join(", ")}
              </s-paragraph>
            ) : null}
            <Action action={places.action} />
          </s-stack>
        </s-section>
      ) : null}

      {timing.medianDays !== null ? (
        <s-section heading="Time from order to dispute">
          <s-stack gap="base">
            <s-paragraph>
              {`Half your disputes arrive within ${plural(timing.medianDays, "day")} of the order (median of ${plural(timing.sample, "dispute")} with an evidence pack).`}
            </s-paragraph>
            <Action action={timing.action} />
          </s-stack>
        </s-section>
      ) : null}

      <s-section heading="Win rate by reason">
        <s-stack gap="base">
          {winRates.rows.length ? (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Reason</s-table-header>
                <s-table-header format="numeric">Won</s-table-header>
                <s-table-header format="numeric">Lost</s-table-header>
                <s-table-header format="numeric">Win rate</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {winRates.rows.map((w) => (
                  <s-table-row key={w.reason}>
                    <s-table-cell>{capitalize(w.label)}</s-table-cell>
                    <s-table-cell>{String(w.won)}</s-table-cell>
                    <s-table-cell>{String(w.lost)}</s-table-cell>
                    <s-table-cell>{w.winRate === null ? "–" : `${w.winRate}%`}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <Empty>No answered disputes decided yet. Win rates show once the bank rules on one you responded to.</Empty>
          )}
          <Action action={winRates.action} />
        </s-stack>
      </s-section>
    </>
  );
}
