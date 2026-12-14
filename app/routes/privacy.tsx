import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { formatDay } from "../lib/letter-tool";
import { PAGE_UPDATED, pageMeta, publicOrigin } from "../lib/seo";
import { PublicPage } from "./_index/site-nav";
import styles from "./_index/styles.module.css";

const TITLE = "Privacy policy | StorePilot";
const DESCRIPTION =
  "What StorePilot reads from your Shopify store, what it keeps, who it shares it with (Anthropic for drafts, Resend for email), and when it is deleted.";

/** The page's "Last updated" date. Bump PAGE_UPDATED["/privacy"] in app/lib/seo.ts whenever the policy changes. */
export const PRIVACY_UPDATED = PAGE_UPDATED["/privacy"];

/** The privacy contact, or null when the deploy hasn't set a real one (the .env.example placeholder counts as unset). */
export function privacyContact(value: string | undefined): string | null {
  const v = value?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /@example\.(com|org|net)$/i.test(v)) return null;
  return v;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  return {
    origin: publicOrigin(request),
    contact: privacyContact(process.env.PRIVACY_CONTACT_EMAIL),
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: "/privacy", origin: data?.origin });

export default function Privacy() {
  const { contact } = useLoaderData<typeof loader>();

  return (
    <PublicPage path="/privacy">
      <article className={`${styles.section} ${styles.policy}`}>
        <h1>StorePilot Privacy Policy</h1>
        <p className={styles.small} style={{ textAlign: "left" }}>
          Last updated: <time dateTime={PRIVACY_UPDATED}>{formatDay(PRIVACY_UPDATED)}</time>
        </p>

        <h2>Who we are</h2>
        <p>
          StorePilot is a Shopify app that helps Shopify Payments merchants answer chargebacks and payment disputes.{" "}
          {contact ? (
            <>
              Questions about this policy or your data can be sent to <a href={`mailto:${contact}`}>{contact}</a>.
            </>
          ) : (
            <>Questions about this policy or your data can be sent to the support contact on StorePilot&apos;s Shopify App Store listing.</>
          )}
        </p>

        <h2>Data we access via Shopify</h2>
        <p>When you install StorePilot, we request only the Shopify API scopes we need to do the job:</p>
        <ul>
          <li>
            <strong>read_orders</strong>: to pull the disputed order (line items, amounts, addresses, fulfillment and
            tracking) into an evidence pack.
          </li>
          <li>
            <strong>read_customers</strong>: to pull the customer&apos;s order history and contact details for the
            disputed order.
          </li>
          <li>
            <strong>read_legal_policies</strong>: to read your store&apos;s refund and shipping policies so we can cite
            them in a rebuttal.
          </li>
          <li>
            <strong>read_shopify_payments_disputes</strong>: to detect and sync disputes so we can prepare a response
            before the deadline.
          </li>
          <li>
            <strong>read_shopify_payments_dispute_evidences</strong>: to read the current evidence Shopify holds for a
            dispute.
          </li>
          <li>
            <strong>write_shopify_payments_dispute_evidences</strong>: to save or submit a rebuttal to Shopify after
            you approve it.
          </li>
        </ul>

        <h2>What we store</h2>
        <ul>
          <li>Your shop&apos;s domain, name and email address, plus your billing plan.</li>
          <li>
            Dispute records: the details Shopify sends about each dispute (reason, status, amounts, ids and
            deadlines).
          </li>
          <li>
            Evidence packs: an assembled snapshot of the disputed order, which includes the customer&apos;s name, email
            address, shipping and billing addresses, IP address, card brand and last four digits only, tracking numbers
            and carrier scan locations, the order note, checkout attributes and discount codes, timeline comments,
            Shopify&apos;s fraud analysis, and where the customer came from before buying. It also summarizes the
            customer&apos;s earlier orders: how many there were, and for those from the year before the disputed one,
            the order number, date, and whether each used the same IP address and shipping address.
          </li>
          <li>Draft rebuttals and their version history, and any notes you add to a dispute.</li>
          <li>An activity log: an audit trail of syncs, drafted responses, edits and submissions.</li>
          <li>Session tokens, stored server side and tied to your Shopify session.</li>
        </ul>
        <p>
          Outcome benchmarks: we use anonymized, aggregated outcome counts (how many disputes of each reason were won or
          lost across stores) to show win rates, and only when at least five stores contribute. No store names, order
          details, customer details or amounts are shared.
        </p>

        <h2>AI drafting (Anthropic)</h2>
        <p>
          StorePilot uses Anthropic&apos;s Claude to write draft rebuttals. On the Growth and Pro plans every draft is
          written by Claude. On the Free plan the first draft for your store is written by Claude and later drafts come
          from templates. When Claude writes a draft, the evidence pack for a dispute and any notes you added to it are
          sent to Anthropic. Shopify&apos;s fraud analysis and staff timeline comments are left out. This happens only
          for the dispute being drafted; per Anthropic&apos;s commercial terms the content is not used to train their
          models. Drafts written from templates are generated on our own servers and nothing is sent to Anthropic. If
          Claude can&apos;t be reached, the template is used instead.
        </p>

        <h2>Email (Resend)</h2>
        <p>
          StorePilot sends email through Resend to the address you set in Settings, or to your store&apos;s email
          address if you haven&apos;t set one: a welcome email after you install, deadline alerts when a dispute
          arrives and before it is due, an outcome email when a bank decides a dispute, and a monthly summary. Deadline
          alerts and the monthly summary are on by default and can be turned off in Settings; with both off, no emails
          are sent. These emails contain your shop name, order numbers, amounts, dispute reasons and deadlines, and no
          customer details.
        </p>

        <h2>Hosting</h2>
        <p>
          StorePilot is hosted on infrastructure provided by Fly.io or Render (depending on deployment), with data
          stored on a persistent volume in the deployment region.
        </p>

        <h2>Retention and deletion</h2>
        <ul>
          <li>Dispute data is kept while the app is installed on your shop.</li>
          <li>
            When you uninstall, we stop using your store&apos;s access straight away but keep your dispute data, so a
            quick reinstall keeps your history. About 48 hours after you uninstall, Shopify sends a{" "}
            <strong>shop/redact</strong> request and we delete everything stored for your shop.
          </li>
          <li>
            If a customer submits a <strong>customers/redact</strong> request, we scrub that customer&apos;s personal
            information from our evidence packs.
          </li>
          <li>
            If a customer submits a <strong>customers/data_request</strong>, we prepare a copy of what we hold about
            that customer for you to download from Settings. The copy is kept for 30 days and then removed.
          </li>
        </ul>

        <h2>What we don&apos;t do</h2>
        <p>
          We do not sell your data or your customers&apos; data, and we do not set tracking cookies beyond the session
          Shopify itself manages. The public demo sets one cookie, <code>sp_demo</code>, holding a random id so each
          visitor gets their own demo store. The demo store is deleted after a day without use. Closing the demo&apos;s
          guided tour sets a second cookie, <code>sp_tour</code>, that only remembers it is closed. We count a few demo
          events (opened, response submitted, install clicked) and install form submissions (not the address typed),
          with no IP address, browser details or cookie stored.
        </p>

        <h2>Security</h2>
        <p>All traffic uses TLS in transit, and session tokens are stored server side rather than in the browser.</p>

        <h2>Changes to this policy</h2>
        <p>If we change this policy, we will update this page and revise the &ldquo;Last updated&rdquo; date above.</p>
      </article>
    </PublicPage>
  );
}
