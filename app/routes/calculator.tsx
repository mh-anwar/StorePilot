import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useState } from "react";
import { useLoaderData } from "react-router";
import { calculate, calculatorFromParams, dollars, savingsSentence, type CalculatorInput } from "../lib/calculator";
import { demoLinkFor } from "../lib/demo/links";
import { pageMeta, publicOrigin } from "../lib/seo";
import { PublicPage, useInstallHref, usePublicSite } from "./_index/site-nav";
import styles from "./_index/styles.module.css";

const TITLE = "Chargeback service fee calculator: keep 100% vs pay 25% | StorePilot";
const DESCRIPTION =
  "See what percentage-fee chargeback services cost your Shopify store in a year, compared with a flat monthly price where you keep everything you win.";

// Reads the same ?disputesPerMonth=…&averageAmount=… as the comparison page, so either link can be shared.
export const loader = ({ request }: LoaderFunctionArgs) => ({
  origin: publicOrigin(request),
  input: calculatorFromParams(new URL(request.url).searchParams),
});

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: "/calculator", origin: data?.origin });

const FIELDS: Array<{ key: keyof CalculatorInput; label: string; hint: string; step: number; max: number }> = [
  { key: "disputesPerMonth", label: "Disputes a month", hint: "Check Shopify Payments > Disputes for the last few months.", step: 1, max: 10000 },
  { key: "averageAmount", label: "Average disputed amount ($)", hint: "Roughly your average order value.", step: 5, max: 1000000 },
  { key: "winRate", label: "Share of disputes won (%)", hint: "Many stores win 30-60% of the disputes they answer.", step: 5, max: 100 },
  { key: "feePercent", label: "Service fee (% of recoveries)", hint: "Contingency services usually keep 20-25%.", step: 1, max: 100 },
];

type RawInput = Record<keyof CalculatorInput, string>;

/** What's typed in each box, parsed for the math. An empty or half-typed box counts as 0 but stays as typed. */
function parsed(raw: RawInput): CalculatorInput {
  const n = (v: string) => {
    const x = Number(v);
    return v.trim() !== "" && Number.isFinite(x) && x >= 0 ? x : 0;
  };
  return {
    disputesPerMonth: n(raw.disputesPerMonth),
    averageAmount: n(raw.averageAmount),
    winRate: n(raw.winRate),
    feePercent: n(raw.feePercent),
  };
}

export default function Calculator() {
  const initial = useLoaderData<typeof loader>().input;
  // The boxes keep their own text, so clearing one to type a new number doesn't snap it to 0.
  const [raw, setRaw] = useState<RawInput>(() => ({
    disputesPerMonth: String(initial.disputesPerMonth),
    averageAmount: String(initial.averageAmount),
    winRate: String(initial.winRate),
    feePercent: String(initial.feePercent),
  }));
  const r = calculate(parsed(raw));
  const { demo } = usePublicSite();
  const installHref = useInstallHref("calculator");

  return (
    <PublicPage path="/calculator">
      <section className={styles.hero}>
        <p className={styles.eyebrow}>Chargeback fee calculator</p>
        <h1 className={styles.name}>Keep 100% of what you win, or pay a quarter of it?</h1>
        <p className={styles.pitch}>
          Percentage-fee chargeback services take a cut of every dispute they win for you. Put in your numbers to see
          what that adds up to in a year.
        </p>
      </section>

      <section className={styles.band} aria-labelledby="inputs">
        <h2 id="inputs" className={styles.h2}>
          Your store
        </h2>
        <div className={styles.grid4}>
          {FIELDS.map((f) => (
            <label key={f.key} className={styles.card}>
              <h3>{f.label}</h3>
              <input
                className={styles.input}
                type="number"
                inputMode="decimal"
                min={0}
                max={f.max}
                step={f.step}
                value={raw[f.key]}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setRaw((prev) => ({ ...prev, [f.key]: value }));
                }}
              />
              <p>{f.hint}</p>
            </label>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="result" aria-live="polite">
        <h2 id="result" className={styles.h2}>
          A year of chargebacks
        </h2>
        <div className={styles.grid3}>
          <div className={styles.card}>
            <h3>Recovered</h3>
            <p className={styles.price}>{dollars(r.recoveredPerYear)}</p>
            <p>Money back from disputes you win.</p>
          </div>
          <div className={styles.card}>
            <h3>{`A ${r.feePercent}% service keeps`}</h3>
            <p className={styles.price}>{dollars(r.serviceFeePerYear)}</p>
            <p>Charged on every win, every year.</p>
          </div>
          <div className={styles.card}>
            <h3>{`StorePilot ${r.plan.label}`}</h3>
            <p className={styles.price}>{dollars(r.planCostPerYear)}</p>
            <p>{r.plan.priceUsd ? `$${r.plan.priceUsd} a month, flat. You keep the rest.` : "Free for up to 3 disputes a month."}</p>
          </div>
        </div>
        <p className={styles.pitch} style={{ marginTop: 32, textAlign: "center" }}>
          {savingsSentence(r)}
        </p>
        <div className={styles.ctas}>
          {demo ? (
            <a className={styles.primary} href={demoLinkFor(null, "tool")}>
              Try the live demo
            </a>
          ) : null}
          <a className={demo ? styles.secondary : styles.primary} href={installHref}>
            Install on my store
          </a>
        </div>
        <p className={styles.small}>
          Estimates only. Win rates depend on the dispute reason and the evidence you have. StorePilot doesn&apos;t
          guarantee outcomes.
        </p>
        <p className={styles.small} style={{ marginTop: 12 }}>
          <a className={styles.link} href="/compare/percentage-fee-chargeback-services">
            Flat fee vs percentage services: the full comparison
          </a>
          {" · "}
          <a className={styles.link} href="/tools/should-i-fight">
            Is this dispute worth fighting?
          </a>
        </p>
      </section>

    </PublicPage>
  );
}
