import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { demoLinkFor } from "../lib/demo/links";
import { reasonLabel } from "../lib/disputes/evidence";
import { codeLabel, NETWORK_CODES } from "../lib/disputes/network-codes";
import {
  cardTitle,
  exampleLetter,
  FIELD_NAMES,
  guideBreadcrumbJsonLd,
  guideBySlug,
  guideDates,
  guideFaqJsonLd,
  guideJsonLd,
  guidePath,
  GUIDES,
  PILLAR_SLUG,
  reasonGuides,
  relatedGuides,
} from "../lib/guides";
import { formatDay } from "../lib/letter-tool";
import { canonicalUrl, pageMeta, publicOrigin } from "../lib/seo";
import { CopyBox } from "./_index/copy-box";
import { errorMeta, PublicErrorBoundary } from "./_index/not-found";
import { PublicPage, useInstallHref, usePublicSite } from "./_index/site-nav";
import styles from "./_index/styles.module.css";

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const guide = guideBySlug(params.slug);
  if (!guide) throw new Response("Not found", { status: 404 });
  const origin = publicOrigin(request);
  const example = exampleLetter(guide);
  return {
    origin,
    guide,
    dates: guideDates(guide),
    // Straight to the demo dispute with this guide's reason, when the demo has one.
    demoHref: demoLinkFor(guide.demoReason ?? guide.slug),
    jsonLd: guideJsonLd(guide, canonicalUrl(origin, guidePath(guide)), origin),
    faqJsonLd: guideFaqJsonLd(guide),
    breadcrumbs: guideBreadcrumbJsonLd(guide, origin),
    example: example ? { letter: example.letter, reason: guide.reasons[0] } : null,
    reasonList: guide.pillar
      ? reasonGuides().map((g) => ({ slug: g.slug, title: cardTitle(g), description: g.description }))
      : [],
    related: relatedGuides(guide).map((g) => ({ slug: g.slug, title: g.title })),
    // The card networks' own codes that show up as this guide's reason.
    networkCodes: guide.reasons.length
      ? NETWORK_CODES.filter((c) => c.guide === guide.slug || c.reasons.some((r) => guide.reasons.includes(r))).map((c) => ({
          slug: c.slug,
          label: codeLabel(c),
          title: c.title,
        }))
      : [],
    // The pillar page already lists every reason guide above.
    others: GUIDES.filter(
      (g) => g.slug !== guide.slug && !guide.related?.includes(g.slug) && !(guide.pillar && g.group === "reason"),
    ).map((g) => ({
      slug: g.slug,
      title: g.title,
    })),
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  data
    ? [
        ...pageMeta({
          title: `${data.guide.title.replace(/[“”]/g, '"')} | StorePilot`,
          description: data.guide.description,
          path: guidePath(data.guide),
          origin: data.origin,
          type: "article",
        }),
        { property: "article:published_time", content: data.dates.published },
        { property: "article:modified_time", content: data.dates.updated },
      ]
    : errorMeta(404);

export const ErrorBoundary = PublicErrorBoundary;

export default function GuidePage() {
  const { guide, related, others, jsonLd, faqJsonLd, breadcrumbs, example, reasonList, dates, demoHref, networkCodes } =
    useLoaderData<typeof loader>();
  const { demo } = usePublicSite();
  const installHref = useInstallHref("guide");
  const headings = guide.headings ?? {};
  return (
    <PublicPage
      path={guidePath(guide)}
      before={
        <>
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbs }} />
          {faqJsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJsonLd }} /> : null}
        </>
      }
    >
      <article className={styles.section}>
        {/* The same trail as the BreadcrumbList data: Chargeback guides > this guide. */}
        <nav aria-label="Breadcrumb" className={styles.crumbs}>
          <a className={styles.link} href="/guides">
            Chargeback guides
          </a>
          {" / "}
          <span aria-current="page">{cardTitle(guide)}</span>
        </nav>
        {guide.slug !== PILLAR_SLUG ? (
          <p className={styles.small} style={{ textAlign: "left" }}>
            New to chargebacks?{" "}
            <a className={styles.link} href={`/guides/${PILLAR_SLUG}`}>
              Start here
            </a>
          </p>
        ) : null}
        <h1 className={styles.name} style={{ textAlign: "left", marginLeft: 0 }}>
          {guide.title}
        </h1>
        {guide.reasons.length ? (
          <p className={styles.small} style={{ textAlign: "left" }}>
            Shopify reason{guide.reasons.length > 1 ? "s" : ""}: {guide.reasons.map((r) => `“${reasonLabel(r)}”`).join(", ")}
          </p>
        ) : null}
        <p className={styles.pitch} style={{ marginLeft: 0 }}>
          {guide.claim}
        </p>
        <p className={styles.small} style={{ textAlign: "left" }}>
          Updated <time dateTime={dates.updated}>{formatDay(dates.updated)}</time>
        </p>

        {guide.sections?.length ? (
          <>
            <nav aria-label="On this page" className={styles.toc}>
              <p className={styles.label}>On this page</p>
              <ol>
                {guide.sections.map((s) => (
                  <li key={s.id}>
                    <a className={styles.link} href={`#${s.id}`}>
                      {s.heading}
                    </a>
                  </li>
                ))}
                {guide.faq?.length ? (
                  <li>
                    <a className={styles.link} href="#faq">
                      Questions merchants ask
                    </a>
                  </li>
                ) : null}
                {reasonList.length ? (
                  <li>
                    <a className={styles.link} href="#reasons">
                      Find the guide for your dispute&apos;s reason
                    </a>
                  </li>
                ) : null}
              </ol>
            </nav>
            {guide.sections.map((s) => (
              <section key={s.id} aria-labelledby={s.id}>
                <h2 id={s.id} className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
                  {s.heading}
                </h2>
                {(s.paragraphs ?? []).map((p) => (
                  <p key={p} className={styles.prose}>
                    {p}
                  </p>
                ))}
                {s.steps?.length ? (
                  <ol className={styles.features}>
                    {s.steps.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ol>
                ) : null}
                {s.bullets?.length ? (
                  <ul className={styles.features}>
                    {s.bullets.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                ) : null}
                {s.links?.length ? (
                  <p className={styles.prose}>
                    Read more:{" "}
                    {s.links.map((l, i) => (
                      <span key={l.href}>
                        {i ? " · " : null}
                        <a className={styles.link} href={l.href}>
                          {l.label}
                        </a>
                      </span>
                    ))}
                  </p>
                ) : null}
                {s.id === "fight-or-accept" ? (
                  <p className={styles.prose}>
                    <a className={styles.link} href="/tools/should-i-fight">
                      Check your dispute with the free “Should I fight it?” tool
                    </a>
                  </p>
                ) : null}
                {s.id === "respond" ? (
                  <p className={styles.prose}>
                    <a className={styles.link} href="/tools/response-letter">
                      Write the explanation with the free response letter tool
                    </a>
                  </p>
                ) : null}
              </section>
            ))}
          </>
        ) : null}

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: guide.sections?.length ? 40 : undefined }}>
          {headings.evidence ?? "Evidence that wins, most important first"}
        </h2>
        <ol className={styles.features}>
          {guide.evidence.map((e) => (
            <li key={e.item}>
              <strong>{e.item}.</strong> {e.why}
            </li>
          ))}
        </ol>

        {guide.fields?.length ? (
          <>
            <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
              Where it goes in Shopify&apos;s dispute evidence
            </h2>
            <ul className={styles.features}>
              {guide.fields.map((f) => (
                <li key={f.fields.join()}>
                  <strong>{f.fields.map((k) => FIELD_NAMES[k]).join(", ")}</strong>{" "}
                  <span className={styles.small}>({f.fields.join(", ")})</span>: {f.what}
                </li>
              ))}
            </ul>
            <p className={styles.small} style={{ textAlign: "left" }}>
              These are the text fields Shopify&apos;s dispute evidence takes. Files, such as screenshots of emails with the
              customer, are uploaded on the dispute page in your Shopify admin.
            </p>
          </>
        ) : null}

        {example ? (
          <>
            <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }} id="example-letter">
              Example response letter
            </h2>
            <p className={styles.prose}>
              This is what our free letter tool writes for a made-up order (a $86 tote bag from “Fern &amp; Field
              Supply”). Use it to see the shape of a good answer: the claim first, then the facts that answer it, then
              what&apos;s attached. Swap in your own order&apos;s details, and leave out anything you can&apos;t show.
            </p>
            <CopyBox text={example.letter} label="Example letter" />
            <p className={styles.prose}>
              <a className={styles.link} href={`/tools/response-letter?reason=${example.reason}`}>
                Write yours with the letter tool
              </a>
              {" · "}
              <a className={styles.link} href={`/tools/should-i-fight?reason=${example.reason}`}>
                Check whether it&apos;s worth fighting
              </a>
            </p>
          </>
        ) : null}

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          {headings.accept ?? "When to accept instead"}
        </h2>
        <p className={styles.pitch} style={{ marginLeft: 0 }}>
          {guide.accept}
        </p>

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
          {headings.mistakes ?? "Common mistakes"}
        </h2>
        <ul className={styles.features}>
          {guide.mistakes.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>

        {guide.faq?.length ? (
          <section aria-labelledby="faq">
            <h2 id="faq" className={styles.h2} style={{ textAlign: "left", marginTop: 40 }}>
              Questions merchants ask
            </h2>
            {guide.faq.map((f) => (
              <div key={f.q}>
                <h3 className={styles.prose} style={{ fontWeight: 600, marginBottom: 4 }}>
                  {f.q}
                </h3>
                <p className={styles.prose} style={{ marginTop: 0 }}>
                  {f.a}
                </p>
              </div>
            ))}
          </section>
        ) : null}

        <div className={styles.card} style={{ marginTop: 40 }}>
          <h3>{guide.closing ? "StorePilot builds this for you" : "Let StorePilot put this together for you"}</h3>
          {guide.closing ? (
            <p>{guide.closing}</p>
          ) : (
          <p>
            StorePilot reads the order, payment checks, tracking, refunds and your policies from Shopify, scores them
            against {guide.reasons.length ? "this checklist" : "the checklist for the dispute's reason"}, tells you
            whether to fight, and drafts the response. You review it and press submit.
          </p>
          )}
          <div className={styles.ctas} style={{ justifyContent: "flex-start", marginTop: 16 }}>
            {demo ? (
              <a className={styles.primary} href={demoHref}>
                Try the live demo
              </a>
            ) : null}
            <a className={demo ? styles.secondary : styles.primary} href={installHref}>
              Install on my store
            </a>
          </div>
        </div>

        {reasonList.length ? (
          <section aria-labelledby="reasons">
            <h2 id="reasons" className={styles.h2} style={{ textAlign: "left", marginTop: 48 }}>
              Find the guide for your dispute&apos;s reason
            </h2>
            <p className={styles.prose}>
              The reason is in Shopify&apos;s email and at the top of the dispute in your admin. Each guide lists the
              evidence that wins it, where it goes in Shopify&apos;s form, and an example letter.
            </p>
            <div className={styles.grid3}>
              {reasonList.map((g) => (
                <a key={g.slug} href={`/guides/${g.slug}`} className={`${styles.card} ${styles.cardlink}`}>
                  <h3>{g.title}</h3>
                  <p>{g.description}</p>
                </a>
              ))}
            </div>
            <p className={styles.prose} style={{ marginTop: 16 }}>
              Only have a code like 10.4, 4853 or F29?{" "}
              <a className={styles.link} href="/reason-codes">
                Look up the reason code
              </a>
            </p>
          </section>
        ) : null}

        {networkCodes.length ? (
          <section aria-labelledby="network-codes">
            <h2 id="network-codes" className={styles.h2} style={{ textAlign: "left", marginTop: 48 }}>
              Card network codes for this reason
            </h2>
            <p className={styles.prose}>
              Shopify&apos;s email may name the card network&apos;s code instead. These are the ones that usually show up as
              this reason.
            </p>
            <ul className={`${styles.features} ${styles.linklist}`}>
              {networkCodes.map((c) => (
                <li key={c.slug}>
                  <a className={styles.link} href={`/reason-codes/${c.slug}`}>
                    {c.label}
                  </a>
                  : {c.title}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {related.length ? (
          <>
            <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 48 }}>
              Read next
            </h2>
            <ul className={`${styles.features} ${styles.linklist}`}>
              {related.map((o) => (
                <li key={o.slug}>
                  <a className={styles.link} href={`/guides/${o.slug}`}>
                    {o.title}
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <h2 className={styles.h2} style={{ textAlign: "left", marginTop: 48 }}>
          {guide.pillar ? "More guides" : "All chargeback guides"}
        </h2>
        <ul className={`${styles.features} ${styles.linklist}`}>
          {others.map((o) => (
            <li key={o.slug}>
              <a className={styles.link} href={`/guides/${o.slug}`}>
                {o.title}
              </a>
            </li>
          ))}
        </ul>
      </article>
    </PublicPage>
  );
}
