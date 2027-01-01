import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect } from "react-router";

import { PLANS } from "../../lib/billing/plans";
import { pillarGuide } from "../../lib/guides";
import { pageMeta } from "../../lib/seo";
import { appUrl } from "../../shopify.server";
import { PublicPage, useInstallHref, usePublicSite } from "./site-nav";
import styles from "./styles.module.css";

const TITLE = "StorePilot: win Shopify Payments chargebacks without the 25% fee";
const DESCRIPTION =
  "StorePilot builds the evidence pack for every Shopify Payments dispute, recommends fight or accept, and drafts the response for you to review. Flat monthly price, free plan, nothing sent without your OK.";

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: "/", origin: data?.origin });

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { origin: (appUrl || url.origin).replace(/\/$/, "") };
};

const STEPS = [
  {
    title: "A dispute arrives",
    body: "StorePilot picks it up from Shopify within seconds and puts the deadline at the top of your inbox. Every plan emails you too.",
  },
  {
    title: "The evidence is gathered for you",
    body: "Order, AVS and CVV checks, tracking and delivery scans, refunds, the customer's past orders and your policies, in one pack. Add your own notes for the bank if you have them.",
  },
  {
    title: "You get a straight answer",
    body: "Fight, accept, or your call, with the reasons listed and what's missing. A $12 fraud claim with no delivery proof isn't worth your afternoon.",
  },
  {
    title: "You review and submit",
    body: "A rebuttal written for that reason code, plus every field the bank asks for. Edit anything. Nothing goes out until you press submit.",
  },
];

const FAQ = [
  {
    q: "Do you take a cut of what I win?",
    a: "No. You pay a flat monthly price, or nothing on the Free plan. Every dollar you recover stays with you.",
  },
  {
    q: "Will it submit anything without me?",
    a: "Never. The bank only accepts one response per dispute, so StorePilot always waits for you to review and press submit.",
  },
  {
    q: "Which disputes does it handle?",
    a: "Chargebacks and inquiries on Shopify Payments, for every reason code: fraudulent, not received, not as described, duplicate, subscription canceled, credit not processed and the rest.",
  },
  {
    q: "What data does it read?",
    a: "Only what a response needs: orders, the customers on disputed orders, your legal policies and the disputes themselves. Claude (Anthropic) reads the evidence pack when it writes a draft. Customer data is erased when Shopify asks, and everything is deleted about 48 hours after you uninstall.",
  },
];

const DEMO_FAQ = {
  q: "Can I see it before installing?",
  a: "Yes. The demo runs the real app against a sample store with ten disputes. Draft, edit, submit and let the bank decide.",
};

/** The questions, with the demo one only when this server runs the demo. */
function faqFor(demo: boolean) {
  return demo ? [...FAQ, DEMO_FAQ] : FAQ;
}

/** schema.org FAQPage for search rich results. "<" is escaped so the JSON can't close the script tag. */
export function faqJsonLd(demo = true): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqFor(demo).map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  }).replace(/</g, "\\u003c");
}

const AFTER_INSTALL = [
  {
    title: "Approve, and your disputes sync",
    body: "Shopify shows what StorePilot can read and asks you to approve. StorePilot then reads your open disputes, with the closest deadline at the top.",
  },
  {
    title: "Your first dispute is prepared",
    body: "Open it and StorePilot gathers the evidence, scores it, says fight or accept, and drafts the response. On Pro, new disputes are ready before you open them.",
  },
  {
    title: "You review and submit",
    body: "Edit anything you like. Nothing goes to the bank until you press submit.",
  },
];

const TOOLS = [
  {
    href: "/tools/should-i-fight",
    title: "Should I fight it?",
    body: "Tick the evidence you have and get a score and a fight-or-accept answer, the same way the app decides.",
  },
  {
    href: "/tools/response-letter",
    title: "Response letter generator",
    body: "Pick the reason, add a few order details, and get a rebuttal letter and an evidence checklist.",
  },
  {
    href: "/calculator",
    title: "Fee calculator",
    body: "What a service that takes a percentage of your wins costs in a year, next to a flat price.",
  },
];

export default function Index() {
  const site = usePublicSite();
  const installHref = useInstallHref("landing");
  const plans = [PLANS.free, PLANS.growth, PLANS.pro];
  const pillar = pillarGuide();
  const faq = faqFor(site.demo);

  return (
    <PublicPage path="/" before={<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJsonLd(site.demo) }} />}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>For stores on Shopify Payments</p>
        <h1 className={styles.name}>Stop losing chargebacks you never answered.</h1>
        <p className={styles.pitch}>
          StorePilot builds the evidence pack for every dispute, tells you whether it&apos;s worth fighting, and drafts
          the response. You review it and press submit. No 25% cut of what you win.
        </p>
        <div className={styles.ctas}>
          {site.demo ? (
            <a className={styles.primary} href="/demo?from=landing">
              Try the live demo
            </a>
          ) : null}
          <a className={site.demo ? styles.secondary : styles.primary} href={installHref}>
            Install on my store
          </a>
        </div>
        <p className={styles.small}>Free plan included. Paid plans have a 7-day trial, billed through Shopify.</p>
      </section>

      <section className={styles.section} style={{ paddingTop: 0 }} aria-label="Just got a chargeback?">
        <a href={`/guides/${pillar.slug}`} className={`${styles.card} ${styles.cardlink} ${styles.featured}`}>
          <p className={styles.eyebrow}>Just got a chargeback email?</p>
          <h2 className={styles.featuredTitle}>{pillar.title}</h2>
          <p>{pillar.description}</p>
        </a>
      </section>

      <section className={styles.band} aria-labelledby="why">
        <h2 id="why" className={styles.h2}>
          Why most small stores lose disputes
        </h2>
        <div className={styles.grid3}>
          <div className={styles.card}>
            <h3>The deadline slips by</h3>
            <p>Unanswered disputes close as lost, and you still pay the chargeback fee.</p>
          </div>
          <div className={styles.card}>
            <h3>The evidence is everywhere</h3>
            <p>Payment checks, tracking, refunds and policies sit on different admin pages. Collecting them takes an hour.</p>
          </div>
          <div className={styles.card}>
            <h3>Services take a quarter</h3>
            <p>
              Done-for-you chargeback services keep 20-25% of what they recover. StorePilot is a flat price.{" "}
              <a className={styles.link} href="/calculator">
                See the difference for your store
              </a>
            </p>
          </div>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="how">
        <h2 id="how" className={styles.h2}>
          How it works
        </h2>
        <ol className={styles.steps}>
          {STEPS.map((s) => (
            <li key={s.title} className={styles.step}>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <img
          className={styles.shot}
          src="/screenshots/dispute.png"
          alt="A dispute in StorePilot: evidence checklist, recommendation and drafted response"
          width={1440}
          height={952}
          loading="lazy"
          decoding="async"
        />
      </section>

      <section id="tools" className={styles.section} aria-labelledby="tools-h">
        <h2 id="tools-h" className={styles.h2}>
          Free tools, no install needed
        </h2>
        <div className={styles.grid3}>
          {TOOLS.map((t) => (
            <a key={t.href} href={t.href} className={`${styles.card} ${styles.cardlink}`}>
              <h3>{t.title}</h3>
              <p>{t.body}</p>
            </a>
          ))}
        </div>
        <p className={styles.small} style={{ marginTop: 20 }}>
          Comparing options?{" "}
          <a className={styles.link} href="/compare/percentage-fee-chargeback-services">
            Flat fee vs services that take a percentage
          </a>
        </p>
      </section>

      <section className={styles.band} aria-labelledby="pricing">
        <h2 id="pricing" className={styles.h2}>
          Pricing
        </h2>
        <div className={styles.grid3}>
          {plans.map((p) => (
            <div key={p.key} className={styles.card}>
              <h3>{p.label}</h3>
              <p className={styles.price}>{p.priceUsd === 0 ? "$0" : `$${p.priceUsd}/month`}</p>
              <ul className={styles.features}>
                {p.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="faq">
        <h2 id="faq" className={styles.h2}>
          Questions
        </h2>
        <div className={styles.faq}>
          {faq.map((f) => (
            <details key={f.q} className={styles.qa}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section id="install" className={styles.band} aria-labelledby="install-h">
        <h2 id="install-h" className={styles.h2}>
          Install StorePilot
        </h2>
        <ol className={styles.steps} aria-label="What happens after you install">
          {AFTER_INSTALL.map((s) => (
            <li key={s.title} className={styles.step}>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        {site.appStoreUrl ? (
          <div className={styles.ctas}>
            <a className={styles.primary} href={site.appStoreUrl}>
              Install from the Shopify App Store
            </a>
          </div>
        ) : (
          <p className={styles.small}>
            Public installs are not open yet. For a development store, use Install app in the Shopify Dev Dashboard.
          </p>
        )}
        <p className={styles.small}>
          Already installed? Open <a href="https://admin.shopify.com/">Shopify admin</a> and choose Apps → StorePilot.
        </p>
      </section>

    </PublicPage>
  );
}
