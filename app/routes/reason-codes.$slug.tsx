import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { reasonLabel } from "../lib/disputes/evidence";
import {
  codeLabel,
  DEADLINE_NOTE,
  NETWORK_CODES,
  NETWORK_NAMES,
  networkCodeBySlug,
  networkCodeJsonLd,
} from "../lib/disputes/network-codes";
import { guideBySlug, guideForReason } from "../lib/guides";
import { publicOrigin, socialImage } from "../lib/seo";
import styles from "./_index/styles.module.css";

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const code = networkCodeBySlug(params.slug);
  if (!code) throw new Response("Not found", { status: 404 });
  const origin = publicOrigin(request);
  const url = `${origin}/reason-codes/${code.slug}`;
  const guide = guideBySlug(code.guide)!;
  // Other reasons this code can show up as in Shopify, each with its guide.
  const alsoGuides = code.reasons
    .map((r) => ({ reason: reasonLabel(r), guide: guideForReason(r) }))
    .filter((x) => x.guide && x.guide.slug !== guide.slug)
    .map((x) => ({ reason: x.reason, slug: x.guide!.slug, title: x.guide!.title }));
  return {
    origin,
    url,
    code,
    label: codeLabel(code),
    networkName: NETWORK_NAMES[code.network],
    shopifyReasons: code.reasons.map(reasonLabel),
    guide: { slug: guide.slug, title: guide.title },
    alsoGuides,
    jsonLd: networkCodeJsonLd(code, url),
    siblings: NETWORK_CODES.filter((c) => c.network === code.network && c.slug !== code.slug).map((c) => ({
      slug: c.slug,
      code: c.code,
      title: c.title,
    })),
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data) return [{ title: "Reason code not found | StorePilot" }];
  const title = `${data.label} chargeback (${data.code.name}): what it means and how to respond | StorePilot`;
  const description = `What ${data.label} means on a Shopify Payments dispute, what the cardholder claims, and the evidence that wins it.`;
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:type", content: "article" },
    { tagName: "link", rel: "canonical", href: data.url },
    ...socialImage(data.origin),
  ];
};

export default function ReasonCodePage() {
  const { code, label, networkName, shopifyReasons, guide, alsoGuides, siblings, jsonLd } = useLoaderData<typeof loader>();
  return (
    <main className={styles.page}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <article className={styles.section}>
        <p className={styles.eyebrow}>
          <a className={styles.link} href="/reason-codes">
            Chargeback reason codes
          </a>
        </p>
        <h1 className={styles.name} style={{ textAlign: "left", marginLeft: 0 }}>
          {networkName} reason code {code.code}: {code.name}
        </h1>
        <p className={styles.small} style={{ textAlign: "left" }}>
          In Shopify it usually shows as {shopifyReasons.map((r) => `“${r}”`).join(" or ")}.
        </p>

        <h2 className={styles.h2} style={{ textAlign: "left" }}>
          What it means
        </h2>
        <p className={styles.pitch} style={{ marginLeft: 0 }}>
          {code.title}.
        </p>

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          What the cardholder claims
        </h2>
        <p className={styles.pitch} style={{ marginLeft: 0 }}>
          {code.claim}
        </p>

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          Evidence that wins, most important first
        </h2>
        <ol className={styles.features}>
          {code.evidence.map((e) => (
            <li key={e}>{e}.</li>
          ))}
        </ol>
        {code.note ? (
          <div className={styles.card} style={{ marginTop: 24 }}>
            <h3>Worth knowing</h3>
            <p>{code.note}</p>
          </div>
        ) : null}

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          How long you have
        </h2>
        <p className={styles.pitch} style={{ marginLeft: 0 }}>
          {DEADLINE_NOTE}
        </p>

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          Next steps
        </h2>
        <ul className={styles.features}>
          <li>
            Read the full guide:{" "}
            <a className={styles.link} href={`/guides/${guide.slug}`}>
              {guide.title}
            </a>
          </li>
          {alsoGuides.map((g) => (
            <li key={g.slug}>
              If Shopify shows “{g.reason}”:{" "}
              <a className={styles.link} href={`/guides/${g.slug}`}>
                {g.title}
              </a>
            </li>
          ))}
          <li>
            <a className={styles.link} href="/tools/response-letter">
              Write a response letter for free
            </a>
          </li>
        </ul>

        <div className={styles.card} style={{ marginTop: 40 }}>
          <h3>Let StorePilot answer it for you</h3>
          <p>
            StorePilot reads the order, payment checks, tracking, refunds and your policies from Shopify, shows the {label}{" "}
            code in plain words, tells you whether the dispute is worth fighting, and drafts the response. You review it and
            press submit.
          </p>
          <div className={styles.ctas} style={{ justifyContent: "flex-start", marginTop: 16 }}>
            <a className={styles.primary} href="/demo">
              Try the live demo
            </a>
            <a className={styles.secondary} href="/#install">
              Install on my store
            </a>
          </div>
        </div>

        {siblings.length ? (
          <>
            <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 48 }}>
              Other {networkName} codes
            </h2>
            <ul className={styles.features}>
              {siblings.map((c) => (
                <li key={c.slug}>
                  <a className={styles.link} href={`/reason-codes/${c.slug}`}>
                    {networkName} {c.code}
                  </a>
                  : {c.title}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className={styles.small} style={{ textAlign: "left", marginTop: 32 }}>
          <a className={styles.link} href="/reason-codes">
            All reason codes
          </a>
        </p>
      </article>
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
        <a className={styles.link} href="/privacy">
          Privacy
        </a>
      </nav>
    </main>
  );
}
