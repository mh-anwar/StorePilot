import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { reasonLabel } from "../lib/disputes/evidence";
import { cardTitle, GUIDE_GROUPS, GUIDES } from "../lib/guides";
import { publicOrigin, socialImage } from "../lib/seo";
import styles from "./_index/styles.module.css";

const TITLE = "Shopify chargeback guides: what evidence wins each dispute | StorePilot";
const DESCRIPTION =
  "Plain guides to every Shopify Payments chargeback reason, plus inquiries, deadlines, what happens after you submit, and how to prevent chargebacks.";

export const loader = ({ request }: LoaderFunctionArgs) => ({ origin: publicOrigin(request) });

export const meta: MetaFunction<typeof loader> = ({ data }) => [
  { title: TITLE },
  { name: "description", content: DESCRIPTION },
  { property: "og:title", content: TITLE },
  { property: "og:description", content: DESCRIPTION },
  ...socialImage(data?.origin),
];

export default function Guides() {
  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>Chargeback guides</p>
        <h1 className={styles.name}>Got a chargeback on Shopify? Start here.</h1>
        <p className={styles.pitch}>
          Every dispute has a reason, and each reason needs different evidence. Pick the one in your dispute email.
          The deadline is usually 7 to 21 days, and a dispute with no response is closed as lost.
        </p>
      </section>
      <p className={styles.small} style={{ marginTop: 24 }}>
        Need the words, not just the checklist?{" "}
        <a className={styles.link} href="/tools/response-letter">
          Write a response letter for free
        </a>
      </p>
      {GUIDE_GROUPS.map((group, i) => (
        <section key={group.id} className={i % 2 ? styles.section : styles.band} aria-labelledby={`group-${group.id}`}>
          <h2 id={`group-${group.id}`} className={styles.h2} style={{ textAlign: "center" }}>
            {group.title}
          </h2>
          <p className={styles.small} style={{ marginBottom: 20 }}>
            {group.intro}
          </p>
          <div className={styles.grid3}>
            {GUIDES.filter((g) => g.group === group.id).map((g) => (
              <a key={g.slug} href={`/guides/${g.slug}`} className={styles.card} style={{ textDecoration: "none", color: "inherit" }}>
                <h3>{cardTitle(g)}</h3>
                <p>{g.description}</p>
                {g.reasons.length ? (
                  <p className={styles.small} style={{ textAlign: "left", marginTop: 8 }}>
                    Shopify reason: {g.reasons.map((r) => reasonLabel(r)).join(", ")}
                  </p>
                ) : null}
              </a>
            ))}
          </div>
        </section>
      ))}
      <nav className={styles.nav} aria-label="Footer">
        <a className={styles.link} href="/">
          StorePilot
        </a>
        <a className={styles.link} href="/demo">
          Demo
        </a>
        <a className={styles.link} href="/tools/response-letter">
          Letter generator
        </a>
        <a className={styles.link} href="/reason-codes">
          Reason codes
        </a>
        <a className={styles.link} href="/privacy">
          Privacy
        </a>
      </nav>
    </main>
  );
}
