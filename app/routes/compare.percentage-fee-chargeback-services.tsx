import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { useState } from "react";
import { PLANS } from "../lib/billing/plans";
import { calculate, CALCULATOR_DEFAULTS, type CalculatorInput } from "../lib/calculator";
import { articleData, breadcrumbData, canonicalUrl, jsonLd, PAGE_UPDATED, pageMeta, publicOrigin } from "../lib/seo";
import { FooterNav, TopNav } from "./_index/site-nav";
import styles from "./_index/styles.module.css";

const PATH = "/compare/percentage-fee-chargeback-services";
const TITLE = "Flat fee vs percentage chargeback services for Shopify stores | StorePilot";
const H1 = "Flat monthly fee or a percentage of what you win?";
const DESCRIPTION =
  "How chargeback services that take a percentage of recovered money compare with a flat monthly price, with a calculator for your own numbers.";

const KEYS: Array<keyof CalculatorInput> = ["disputesPerMonth", "averageAmount", "winRate", "feePercent"];

/** Calculator inputs from the URL, so the numbers work (and can be shared) without JavaScript. */
export function calculatorFromParams(params: URLSearchParams): CalculatorInput {
  const out = { ...CALCULATOR_DEFAULTS };
  for (const k of KEYS) {
    const raw = params.get(k);
    const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
    if (Number.isFinite(n) && n >= 0) out[k] = n;
  }
  return out;
}

export const loader = ({ request }: LoaderFunctionArgs) => {
  const origin = publicOrigin(request);
  const updated = PAGE_UPDATED[PATH];
  return {
    origin,
    input: calculatorFromParams(new URL(request.url).searchParams),
    jsonLd: jsonLd([
      articleData({
        title: H1,
        description: DESCRIPTION,
        url: canonicalUrl(origin, PATH),
        origin,
        published: updated,
        modified: updated,
      }),
      breadcrumbData(origin, [{ name: "Flat fee vs percentage", path: PATH }]),
    ]),
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH, origin: data?.origin, type: "article" });

const dollars = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

const FIELDS: Array<{ key: keyof CalculatorInput; label: string; step: number }> = [
  { key: "disputesPerMonth", label: "Disputes a month", step: 1 },
  { key: "averageAmount", label: "Average disputed amount ($)", step: 5 },
  { key: "winRate", label: "Share you win (%)", step: 5 },
  { key: "feePercent", label: "Service's percentage (%)", step: 1 },
];

const ROWS: Array<{ topic: string; percentage: string; flat: string }> = [
  {
    topic: "How you pay",
    percentage: "A share of every dispute they win for you, often 20 to 25%. Usually nothing when they lose.",
    flat: `A set monthly price: $${PLANS.growth.priceUsd} on Growth, $${PLANS.pro.priceUsd} on Pro, or $0 on the Free plan (up to ${PLANS.free.packsPerMonth} disputes a month). The same whether you win or lose.`,
  },
  {
    topic: "Who does the work",
    percentage: "They gather the evidence, write the response and submit it for you.",
    flat: "StorePilot gathers the evidence from Shopify and drafts the response. You read it, change anything, and press submit.",
  },
  {
    topic: "What you see before it's sent",
    percentage: "Depends on the service. Ask whether you approve each response before it's submitted.",
    flat: "Everything. Nothing goes to the bank until you submit it.",
  },
  {
    topic: "Which disputes get answered",
    percentage: "Depends on the service. A case they're unlikely to win earns them nothing, so ask which disputes they answer.",
    flat: "You decide. StorePilot scores each dispute and says fight or accept, with the reasons.",
  },
  {
    topic: "Your time per dispute",
    percentage: "Close to none.",
    flat: "A few minutes to review and submit.",
  },
  {
    topic: "Cost as you grow",
    percentage: "Goes up with every dollar recovered.",
    flat: "Stays the same within a plan.",
  },
];

export default function Compare() {
  const { input: initial, jsonLd: data } = useLoaderData<typeof loader>();
  const [input, setInput] = useState<CalculatorInput>(initial);
  const r = calculate(input);

  return (
    <main className={styles.page}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: data }} />
      <TopNav />
      <section className={styles.hero}>
        <p className={styles.eyebrow}>Comparison</p>
        <h1 className={styles.name}>{H1}</h1>
        <p className={styles.pitch}>
          There are two common ways to get help with Shopify chargebacks: a service that answers disputes for you and
          keeps a percentage of what it wins, or a tool with a flat price that does the gathering and writing while you
          keep control. Both can work. Here is how they differ, and what each costs at your volume.
        </p>
      </section>

      <section className={styles.band} aria-labelledby="table-h">
        <div>
          <h2 id="table-h" className={styles.h2}>
            Side by side
          </h2>
          <div className={styles.tablewrap}>
            <table className={`${styles.table} ${styles.card}`} style={{ padding: 0 }}>
              <thead>
                <tr>
                  <th scope="col" />
                  <th scope="col">Services that take a percentage</th>
                  <th scope="col">StorePilot (flat price)</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.topic}>
                    <th scope="row">{row.topic}</th>
                    <td>{row.percentage}</td>
                    <td>{row.flat}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={styles.small} style={{ marginTop: 12 }}>
            Services differ, so check the terms of any you&apos;re considering: the percentage, whether there&apos;s a
            minimum or setup fee, and whether you see responses before they&apos;re sent.
          </p>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="calc-h">
        <h2 id="calc-h" className={styles.h2}>
          What it costs at your volume
        </h2>
        <form method="get" action={PATH} onSubmit={(e) => e.preventDefault()}>
          <div className={styles.grid4}>
            {FIELDS.map((f) => (
              <label key={f.key} className={styles.card}>
                <span className={styles.label}>{f.label}</span>
                <input
                  className={styles.input}
                  style={{ marginTop: 8 }}
                  type="number"
                  name={f.key}
                  inputMode="decimal"
                  min={0}
                  step={f.step}
                  defaultValue={String(initial[f.key])}
                  onChange={(e) => {
                    const value = Number(e.currentTarget.value);
                    setInput((prev) => ({ ...prev, [f.key]: Number.isFinite(value) && value >= 0 ? value : 0 }));
                  }}
                />
              </label>
            ))}
          </div>
          <noscript>
            <p style={{ textAlign: "center", marginTop: 16 }}>
              <button type="submit" className={styles.button}>
                Work it out
              </button>
            </p>
          </noscript>
        </form>
        <div className={styles.grid3} style={{ marginTop: 24 }} aria-live="polite">
          <div className={styles.card}>
            <h3>Recovered in a year</h3>
            <p className={styles.price}>{dollars(r.recoveredPerYear)}</p>
            <p>Disputes a month x 12 x average amount x share won.</p>
          </div>
          <div className={styles.card}>
            <h3>{`A ${r.feePercent}% service keeps`}</h3>
            <p className={styles.price}>{dollars(r.serviceFeePerYear)}</p>
            <p>Its share of what&apos;s recovered.</p>
          </div>
          <div className={styles.card}>
            <h3>{`StorePilot ${r.plan.label}`}</h3>
            <p className={styles.price}>{dollars(r.planCostPerYear)}</p>
            <p>{r.plan.priceUsd ? `$${r.plan.priceUsd} a month for 12 months.` : `Free for up to ${PLANS.free.packsPerMonth} disputes a month.`}</p>
          </div>
        </div>
        <p className={styles.pitch} style={{ marginTop: 24, textAlign: "center" }}>
          {r.savingsPerYear > 0
            ? `At these numbers a flat price leaves you ${dollars(r.savingsPerYear)} more a year.`
            : r.savingsPerYear < 0
              ? `At these numbers the percentage service costs ${dollars(-r.savingsPerYear)} less a year. If you win little, a flat price may not pay off.`
              : "At these numbers both cost about the same."}
        </p>
        <p className={styles.small}>
          Estimates only. It assumes both win the same share of disputes, which depends on the reason and your
          evidence. StorePilot doesn&apos;t guarantee outcomes.
        </p>
      </section>

      <section className={styles.band} aria-labelledby="when-h">
        <div>
          <h2 id="when-h" className={styles.h2}>
            Which one fits your store
          </h2>
          <div className={styles.grid2}>
            <div className={styles.card}>
              <h3>A percentage service can make sense if</h3>
              <ul className={styles.features}>
                <li>You get very few disputes and win few of them, so a share of a small amount is cheap.</li>
                <li>You don&apos;t want to look at disputes at all, even for a few minutes.</li>
                <li>You take payments outside Shopify Payments and want one service for all of them.</li>
              </ul>
            </div>
            <div className={styles.card}>
              <h3>A flat price usually wins if</h3>
              <ul className={styles.features}>
                <li>You get a few disputes a month or more, or your orders are large.</li>
                <li>You want to see and approve every response before the bank does.</li>
                <li>You want to decide which disputes to fight, including small ones a service might skip.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="try-h">
        <h2 id="try-h" className={styles.h2}>
          See what the flat-price route looks like
        </h2>
        <div className={styles.ctas}>
          <a className={styles.primary} href="/demo">
            Try the live demo
          </a>
          <a className={styles.secondary} href="/#install">
            Install on my store
          </a>
        </div>
        <p className={styles.small}>
          Or try the free tools first:{" "}
          <a className={styles.link} href="/tools/should-i-fight">
            should I fight it?
          </a>
          {" · "}
          <a className={styles.link} href="/tools/response-letter">
            response letter
          </a>
          {" · "}
          <a className={styles.link} href="/calculator">
            fee calculator
          </a>
        </p>
      </section>

      <FooterNav skip={PATH} />
    </main>
  );
}
