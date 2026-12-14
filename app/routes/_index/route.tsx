import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect, useActionData, useLoaderData } from "react-router";

import { PLANS } from "../../lib/billing/plans";
import { pillarGuide } from "../../lib/guides";
import { trackInstallSubmitted } from "../../lib/demo/demo.server";
import { installSource } from "../../lib/public-site";
import { pageMeta } from "../../lib/seo";
import { appUrl, shopifyConfigured } from "../../shopify.server";
import { normalizeShopDomain } from "./shop-domain";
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

  // Where the visitor pressed "Install" (installHref), kept for the form's submission count.
  return { from: installSource(url.searchParams.get("from")) ?? "landing", origin: (appUrl || url.origin).replace(/\/$/, "") };
};

/**
 * The install form posts here. Whatever the merchant pasted is turned into
 * their myshopify.com domain, then Shopify's login takes over (/auth/login
 * reads ?shop= and redirects to the install screen).
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  const raw = form.get("shop");
  const value = typeof raw === "string" ? raw.slice(0, 200) : "";
  if (!shopifyConfigured) return { error: "Installs are not open on this server yet.", value };
  const result = normalizeShopDomain(value);
  if (!result.ok) return { error: result.error, value };
  // Counted with where the install button was (a fixed word), never the domain.
  await trackInstallSubmitted(request, installSource(form.get("from")) ?? "landing");
  throw redirect(`/auth/login?shop=${encodeURIComponent(result.shop)}`);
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

function InstallForm({ from, submitLabel }: { from: string; submitLabel: string }) {
  const actionData = useActionData<typeof action>();
  const [value, setValue] = useState(actionData?.value ?? "");
  const [clientError, setClientError] = useState<string | null>(null);
  // The server's error is about what was submitted; once the merchant edits the box it no longer applies.
  // (The form posts natively, so each server answer is a fresh page and this starts false again.)
  const [edited, setEdited] = useState(false);
  const result = value.trim() ? normalizeShopDomain(value) : null;
  const preview = result?.ok && result.shop !== value.trim().toLowerCase() ? result.shop : null;
  const error = clientError ?? (edited ? null : actionData?.error) ?? null;

  return (
    <form
      method="post"
      // #install: when the server answers (no JavaScript yet), the page opens at the form and its message.
      action="/?index#install"
      className={styles.form}
      noValidate
      onSubmit={(e) => {
        const r = normalizeShopDomain(value);
        if (!r.ok) {
          e.preventDefault();
          setClientError(r.error);
          return;
        }
        // Send the cleaned-up domain; the server checks it again either way.
        const input = e.currentTarget.elements.namedItem("shop");
        if (input instanceof HTMLInputElement) input.value = r.shop;
      }}
    >
      <label htmlFor="shop" className={styles.label}>
        Your store&apos;s Shopify address
      </label>
      <input
        type="text"
        name="shop"
        id="shop"
        placeholder="my-store.myshopify.com"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={styles.input}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby="shop-help"
        onChange={(e) => {
          setValue(e.currentTarget.value);
          setClientError(null);
          setEdited(true);
        }}
      />
      <input type="hidden" name="from" value={from} />
      <div id="shop-help" aria-live="polite">
        {error ? (
          <p className={styles.error}>{error}</p>
        ) : preview ? (
          <p className={styles.hint}>
            We&apos;ll use <span className={styles.code}>{preview}</span>
          </p>
        ) : (
          <p className={styles.hint}>
            <span className={styles.code}>my-store</span>, <span className={styles.code}>my-store.myshopify.com</span>{" "}
            or a link from your Shopify admin all work.
          </p>
        )}
      </div>
      <details className={styles.hint}>
        <summary>Where do I find this?</summary>
        <ul>
          <li>
            Open your Shopify admin and copy the address bar. It looks like{" "}
            <span className={styles.code}>admin.shopify.com/store/my-store</span>; paste the whole thing.
          </li>
          <li>
            Or, in your Shopify admin, go to Settings &gt; Domains and use the address that ends in{" "}
            <span className={styles.code}>.myshopify.com</span>.
          </li>
          <li>Your own domain (like mystore.com) won&apos;t work here.</li>
        </ul>
      </details>
      <button type="submit" className={styles.button}>
        {submitLabel}
      </button>
    </form>
  );
}

export default function Index() {
  const { from } = useLoaderData<typeof loader>();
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
          <>
            <div className={styles.ctas}>
              <a className={styles.primary} href={site.appStoreUrl}>
                Install from the Shopify App Store
              </a>
            </div>
            {site.installsOpen ? (
              <details className={styles.hint} style={{ maxWidth: 480, margin: "16px auto 0" }}>
                <summary>Already installed? Log in</summary>
                <InstallForm from={from} submitLabel="Log in" />
              </details>
            ) : null}
          </>
        ) : site.installsOpen ? (
          <InstallForm from={from} submitLabel="Install or log in" />
        ) : (
          <p className={styles.small}>
            Installs are not open on this server yet.{site.demo ? " The demo works without a store." : ""}
          </p>
        )}
      </section>

    </PublicPage>
  );
}
