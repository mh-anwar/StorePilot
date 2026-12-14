import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { useId, useMemo, useState } from "react";
import { demoLinkFor } from "../../lib/demo/links";
import { guideForReason } from "../../lib/guides";
import { CURRENCIES, LETTER_REASONS } from "../../lib/letter-tool";
import { breadcrumbData, jsonLd, pageMeta, publicOrigin } from "../../lib/seo";
import {
  cleanInput,
  decide,
  DEFAULT_MIN_FIGHT_CENTS,
  fightParams,
  ORDER_KINDS,
  parseFightParams,
  questionsFor,
  type FightInput,
  type OrderKind,
} from "../../lib/should-i-fight";
import { PublicPage, usePublicSite } from "../_index/site-nav";
import styles from "../_index/styles.module.css";

const PATH = "/tools/should-i-fight";
const TITLE = "Should I fight this chargeback? Free Shopify dispute checker | StorePilot";
const DESCRIPTION =
  "Pick the dispute reason, enter the amount and tick the evidence you have. Get an evidence score, a fight or accept answer, and what's missing.";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const origin = publicOrigin(request);
  return {
    origin,
    input: parseFightParams(new URL(request.url).searchParams),
    jsonLd: jsonLd([
      {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        name: "Should I fight this chargeback?",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Any",
        description: DESCRIPTION,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
      // No "Tools" crumb: there is no tools index page, and "/#tools" is the home page again.
      breadcrumbData(origin, [{ name: "Should I fight it?", path: PATH }]),
    ]),
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH, origin: data?.origin });

const STATUS_TEXT = { strong: "Have it", weak: "Partly", missing: "Missing" } as const;

export default function ShouldIFight() {
  const initial = useLoaderData<typeof loader>();
  const [input, setInput] = useState<FightInput>(initial.input);
  // What's typed in the amount box, so clearing it doesn't snap to 0.
  const [amountRaw, setAmountRaw] = useState(String(initial.input.amount));
  const result = useMemo(() => decide(input), [input]);
  const { demo } = usePublicSite();
  const questions = questionsFor(input.reason, input.order);
  const guide = guideForReason(input.reason);
  const ids = { reason: useId(), type: useId(), amount: useId(), currency: useId(), order: useId() };

  const update = (next: Partial<FightInput>) => {
    setInput((prev) => {
      const merged = cleanInput({ ...prev, ...next });
      try {
        window.history.replaceState(null, "", `${PATH}?${fightParams(merged).toString()}`);
      } catch {
        // Not worth failing over: the result on the page is what matters.
      }
      return merged;
    });
  };
  const toggle = (key: string, on: boolean) =>
    update({ have: on ? [...input.have, key] : input.have.filter((k) => k !== key) });

  const tone =
    result.recommendation === "FIGHT" ? styles.fight : result.recommendation === "ACCEPT" ? styles.accept : styles.review;

  return (
    <PublicPage path={PATH} before={<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: initial.jsonLd }} />}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>Free tool</p>
        <h1 className={styles.name}>Should I fight this chargeback?</h1>
        <p className={styles.pitch}>
          Tick the evidence you have. You get the same score and fight-or-accept answer StorePilot gives inside the
          app, using the same checklist for each reason. It runs in your browser and nothing is saved.
        </p>
      </section>

      <form
        method="get"
        action={PATH}
        onSubmit={(e) => {
          // With JavaScript the answer is already up to date; the URL is too.
          e.preventDefault();
        }}
      >
        <section className={styles.band} aria-labelledby="dispute-h">
          <div>
            <h2 id="dispute-h" className={styles.h2}>
              Your dispute
            </h2>
            <div className={styles.grid4}>
              <div className={styles.card}>
                <label className={styles.label} htmlFor={ids.reason}>
                  Reason
                </label>
                <select
                  id={ids.reason}
                  name="reason"
                  className={styles.input}
                  value={input.reason}
                  onChange={(e) => update({ reason: e.currentTarget.value as FightInput["reason"] })}
                >
                  {LETTER_REASONS.map((r) => (
                    <option key={r.reason} value={r.reason}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <p className={styles.hint}>As shown on the dispute in Shopify.</p>
              </div>
              <div className={styles.card}>
                <label className={styles.label} htmlFor={ids.type}>
                  Type
                </label>
                <select
                  id={ids.type}
                  name="type"
                  className={styles.input}
                  value={input.inquiry ? "inquiry" : "chargeback"}
                  onChange={(e) => update({ inquiry: e.currentTarget.value === "inquiry" })}
                >
                  <option value="chargeback">Chargeback</option>
                  <option value="inquiry">Inquiry (no money taken yet)</option>
                </select>
              </div>
              <div className={styles.card}>
                <label className={styles.label} htmlFor={ids.amount}>
                  Disputed amount
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id={ids.amount}
                    name="amount"
                    className={styles.input}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={amountRaw}
                    onChange={(e) => {
                      setAmountRaw(e.currentTarget.value);
                      const n = Number(e.currentTarget.value);
                      update({ amount: Number.isFinite(n) && n >= 0 ? n : 0 });
                    }}
                  />
                  <select
                    id={ids.currency}
                    name="currency"
                    aria-label="Currency"
                    className={styles.input}
                    style={{ width: "auto" }}
                    value={input.currency}
                    onChange={(e) => update({ currency: e.currentTarget.value })}
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className={styles.card}>
                <label className={styles.label} htmlFor={ids.order}>
                  What was ordered
                </label>
                <select
                  id={ids.order}
                  name="order"
                  className={styles.input}
                  value={input.order}
                  onChange={(e) => update({ order: e.currentTarget.value as OrderKind })}
                >
                  {ORDER_KINDS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="have-h">
          <div className={styles.grid2}>
            <fieldset className={styles.card} style={{ margin: 0 }}>
              <legend id="have-h" className={styles.h3}>
                {`Evidence you have for a “${result.reasonLabel}” dispute`}
              </legend>
              <ul className={styles.checks}>
                {questions.map((q) => (
                  // Uncontrolled (see test/unit/web-component-booleans.test.ts); the key remounts the box
                  // when it stops or starts applying, so the DOM never disagrees with the state.
                  <li key={`${q.key}:${q.choice}`}>
                    <label>
                      <input
                        type="checkbox"
                        name="have"
                        value={q.key}
                        defaultChecked={input.have.includes(q.key)}
                        disabled={!q.choice || undefined}
                        onChange={(e) => toggle(q.key, e.currentTarget.checked)}
                      />
                      <span>
                        {q.question}
                        {q.weight ? <span className={styles.hint}>{` (${q.weight} points)`}</span> : null}
                        {!q.choice ? <span className={styles.hint}> (doesn&apos;t apply to this order)</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <noscript>
                <button type="submit" className={styles.button} style={{ marginTop: 16 }}>
                  Check my dispute
                </button>
              </noscript>
            </fieldset>

            <div className={styles.card} aria-live="polite" aria-labelledby="verdict-h">
              <p className={styles.label}>StorePilot&apos;s answer</p>
              <h2 id="verdict-h" className={`${styles.verdict} ${tone}`}>
                {result.headline}
              </h2>
              <p style={{ margin: 0 }}>
                Evidence score: <strong>{result.score}</strong> / 100
              </p>
              <div
                className={styles.meter}
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={result.score}
                aria-label="Evidence score"
              >
                <div className={styles.meterFill} style={{ width: `${result.score}%` }} />
              </div>
              <p className={styles.hint}>65 or more: fight. Under 35: accept. In between: your call.</p>
              <ul className={styles.features} style={{ marginTop: 12 }}>
                {result.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {result.small ? (
                <p className={styles.hint} style={{ marginTop: 8 }}>
                  {`StorePilot's default minimum is ${DEFAULT_MIN_FIGHT_CENTS / 100} in your store's currency. Under it, only strong cases (80 or more) are worth the time. You can change it in the app's settings.`}
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </form>

      {result.gaps.length ? (
        <section className={styles.band} aria-labelledby="gaps-h">
          <div>
            <h2 id="gaps-h" className={styles.h2}>
              What&apos;s missing, and how to get it
            </h2>
            <div className={styles.grid3}>
              {result.gaps.map((g) => (
                <div key={g.key} className={styles.card}>
                  <h3>{g.label}</h3>
                  <p className={styles.hint}>{`${STATUS_TEXT[g.status]} · worth ${g.weight} points`}</p>
                  <p style={{ marginTop: 8 }}>{g.howTo}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className={styles.section} aria-labelledby="next-h">
        <h2 id="next-h" className={styles.h2}>
          Next steps
        </h2>
        <div className={styles.grid3}>
          {guide ? (
            <a className={`${styles.card} ${styles.cardlink}`} href={`/guides/${guide.slug}`}>
              <h3>Read the guide</h3>
              <p>{guide.title}</p>
            </a>
          ) : null}
          <a className={`${styles.card} ${styles.cardlink}`} href={`/tools/response-letter?reason=${input.reason}${input.inquiry ? "&type=inquiry" : ""}`}>
            <h3>Write the response letter</h3>
            <p>Our free letter tool writes the explanation for this reason from a few order details.</p>
          </a>
          {demo ? (
            <a className={`${styles.card} ${styles.cardlink}`} href={demoLinkFor(input.inquiry ? "inquiry" : input.reason, "tool")}>
              <h3>See it done for you</h3>
              <p>In the demo, StorePilot reads a sample store&apos;s orders, scores each dispute and drafts the answer.</p>
            </a>
          ) : null}
        </div>
        <p className={styles.small} style={{ marginTop: 24 }}>
          An estimate from what you ticked, not a promise: the bank decides. Inside the app the score comes from your
          real Shopify order data.{" "}
          <a className={styles.link} href="/guides/shopify-chargeback-what-to-do">
            Just got a chargeback? Start here
          </a>
        </p>
      </section>

    </PublicPage>
  );
}
