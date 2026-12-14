import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { reasonLabel } from "../lib/disputes/evidence";
import { cardTitle, GUIDE_GROUPS, GUIDES, pillarGuide } from "../lib/guides";
import { breadcrumbData, jsonLd, pageMeta, publicOrigin } from "../lib/seo";
import { PublicPage } from "./_index/site-nav";
import styles from "./_index/styles.module.css";

const TITLE = "Shopify chargeback guides: what evidence wins each dispute | StorePilot";
const DESCRIPTION =
  "Plain guides to every Shopify Payments chargeback reason, plus inquiries, deadlines, what happens after you submit, and how to prevent chargebacks.";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const origin = publicOrigin(request);
  return { origin, breadcrumbs: jsonLd(breadcrumbData(origin, [{ name: "Chargeback guides", path: "/guides" }])) };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: "/guides", origin: data?.origin });

export default function Guides() {
  const { breadcrumbs } = useLoaderData<typeof loader>();
  const pillar = pillarGuide();
  return (
    <PublicPage path="/guides" before={<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbs }} />}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>Chargeback guides</p>
        <h1 className={styles.name}>Got a chargeback on Shopify? Start here.</h1>
        <p className={styles.pitch}>
          Every dispute has a reason, and each reason needs different evidence. Pick the one in your dispute email.
          The deadline is usually 7 to 21 days, and after it you can&apos;t add evidence.
        </p>
      </section>
      <section className={styles.section} style={{ paddingTop: 0 }} aria-label="Start here">
        <a href={`/guides/${pillar.slug}`} className={`${styles.card} ${styles.cardlink} ${styles.featured}`}>
          <p className={styles.eyebrow}>Just got the email? Read this first</p>
          <h2 className={styles.featuredTitle}>{pillar.title}</h2>
          <p>{pillar.description}</p>
        </a>
        <p className={styles.small} style={{ marginTop: 24 }}>
          Need the words, not just the checklist?{" "}
          <a className={styles.link} href="/tools/response-letter">
            Write a response letter for free
          </a>
          {" · "}
          <a className={styles.link} href="/tools/should-i-fight">
            Check if a dispute is worth fighting
          </a>
        </p>
        <p className={styles.small} style={{ marginTop: 8 }}>
          Your email shows a code like 10.4, 4853 or F29?{" "}
          <a className={styles.link} href="/reason-codes">
            Look up the reason code
          </a>
        </p>
      </section>
      {GUIDE_GROUPS.map((group, i) => (
        <section key={group.id} className={i % 2 ? styles.section : styles.band} aria-labelledby={`group-${group.id}`}>
          <h2 id={`group-${group.id}`} className={styles.h2} style={{ textAlign: "center" }}>
            {group.title}
          </h2>
          <p className={styles.small} style={{ marginBottom: 20 }}>
            {group.intro}
          </p>
          <div className={styles.grid3}>
            {GUIDES.filter((g) => g.group === group.id && !g.pillar).map((g) => (
              <a key={g.slug} href={`/guides/${g.slug}`} className={`${styles.card} ${styles.cardlink}`}>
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
    </PublicPage>
  );
}
