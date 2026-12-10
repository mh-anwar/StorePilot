import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect, useLoaderData } from "react-router";
import { codesByNetwork, lookupNetworkCode } from "../lib/disputes/network-codes";
import { publicOrigin, socialImage } from "../lib/seo";
import styles from "./_index/styles.module.css";

const TITLE = "Chargeback reason codes explained: Visa, Mastercard, Amex, Discover | StorePilot";
const DESCRIPTION =
  "What the reason code in your Shopify dispute email means (10.4, 13.1, 4853, F29…), what the cardholder claims, and the evidence that wins it.";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const origin = publicOrigin(request);
  // The lookup box: "?code=Visa 10.4" goes straight to that code's page.
  const q = url.searchParams.get("code")?.slice(0, 60) ?? null;
  if (q !== null) {
    const hit = lookupNetworkCode(q);
    if (hit) throw redirect(`/reason-codes/${hit.slug}`);
  }
  return { origin, notFound: q?.trim() ? q.trim() : null };
};

export const meta: MetaFunction<typeof loader> = ({ data }) => [
  { title: TITLE },
  { name: "description", content: DESCRIPTION },
  { property: "og:title", content: TITLE },
  { property: "og:description", content: DESCRIPTION },
  ...(data?.origin ? [{ tagName: "link", rel: "canonical", href: `${data.origin}/reason-codes` }] : []),
  ...socialImage(data?.origin),
];

export default function ReasonCodes() {
  const { notFound } = useLoaderData<typeof loader>();
  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>
          <a className={styles.link} href="/guides">
            Chargeback guides
          </a>
        </p>
        <h1 className={styles.name}>What does my chargeback reason code mean?</h1>
        <p className={styles.pitch}>
          Shopify's dispute email names a reason and, often, the card network's code: 10.4, 13.1, 4853, F29. Find yours
          below to see what the cardholder told their bank and what evidence wins it.
        </p>
        <form method="get" action="/reason-codes" className={styles.form} style={{ margin: "24px auto 0" }}>
          <label className={styles.label} htmlFor="code">
            Reason code
          </label>
          <input id="code" name="code" className={styles.input} placeholder="For example: 10.4, Mastercard 4853, F29" maxLength={60} />
          <button type="submit" className={styles.primary}>
            Look it up
          </button>
        </form>
        {notFound ? (
          <p className={styles.small} role="status" style={{ marginTop: 12 }}>
            We don't have a page for “{notFound}” yet. Check the network below, or read the guide for the reason
            Shopify shows.
          </p>
        ) : null}
      </section>
      {codesByNetwork().map((group, i) => (
        <section key={group.network} className={i % 2 ? styles.section : styles.band} aria-labelledby={`net-${group.network}`}>
          <h2 id={`net-${group.network}`} className={styles.h2} style={{ textAlign: "center" }}>
            {group.name} reason codes
          </h2>
          <div className={styles.grid3}>
            {group.codes.map((c) => (
              <a key={c.slug} href={`/reason-codes/${c.slug}`} className={styles.card} style={{ textDecoration: "none", color: "inherit" }}>
                <h3>
                  {group.name} {c.code}
                </h3>
                <p>{c.title}</p>
                <p className={styles.small} style={{ textAlign: "left", marginTop: 8 }}>
                  {c.name}
                </p>
              </a>
            ))}
          </div>
        </section>
      ))}
      <p className={styles.small} style={{ marginTop: 24 }}>
        Codes change as the networks update their rules; the reason Shopify shows on the dispute is what StorePilot scores
        against.
      </p>
      <nav className={styles.nav} aria-label="Footer">
        <a className={styles.link} href="/">
          StorePilot
        </a>
        <a className={styles.link} href="/guides">
          Guides
        </a>
        <a className={styles.link} href="/demo">
          Demo
        </a>
        <a className={styles.link} href="/tools/response-letter">
          Letter generator
        </a>
        <a className={styles.link} href="/privacy">
          Privacy
        </a>
      </nav>
    </main>
  );
}
