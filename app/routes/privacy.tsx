import type { MetaFunction } from "react-router";
import { useLoaderData } from "react-router";

export const meta: MetaFunction = () => [
  { title: "Privacy Policy · StorePilot" },
];

export const loader = async () => {
  return {
    contact: process.env.PRIVACY_CONTACT_EMAIL ?? "privacy@example.com",
  };
};

export default function Privacy() {
  const { contact } = useLoaderData<typeof loader>();

  return (
    <main>
      <style>{`
        main {
          max-width: 720px;
          margin: 0 auto;
          padding: 48px 24px 96px;
          font-family: system-ui, -apple-system, Segoe UI, Roboto,
            Helvetica, Arial, sans-serif;
          color: #1a1a1a;
          line-height: 1.6;
        }
        h1 {
          font-size: 2rem;
          margin: 0 0 8px;
        }
        h2 {
          font-size: 1.25rem;
          margin: 2em 0 0.5em;
        }
        p, li {
          font-size: 1rem;
          color: #303030;
        }
        ul {
          padding-left: 1.25em;
        }
        li {
          margin: 0.35em 0;
        }
        .updated {
          color: #666;
          margin: 0 0 2em;
        }
        a {
          color: #005bd3;
        }
      `}</style>

      <h1>StorePilot Privacy Policy</h1>
      <p className="updated">Last updated: December 3, 2026</p>

      <h2>Who we are</h2>
      <p>
        StorePilot is a Shopify app that helps Shopify Payments merchants answer
        chargebacks and payment disputes. Questions about this policy or your
        data can be sent to{" "}
        <a href={`mailto:${contact}`}>{contact}</a>.
      </p>

      <h2>Data we access via Shopify</h2>
      <p>
        When you install StorePilot, we request only the Shopify API scopes we
        need to do the job:
      </p>
      <ul>
        <li>
          <strong>read_orders</strong> — to pull the disputed order (line items,
          amounts, addresses, fulfillment and tracking) into an evidence pack.
        </li>
        <li>
          <strong>read_customers</strong> — to pull the customer&apos;s order
          history and contact details for the disputed order.
        </li>
        <li>
          <strong>read_legal_policies</strong> — to read your store&apos;s
          refund and shipping policies so we can cite them in a rebuttal.
        </li>
        <li>
          <strong>read_shopify_payments_disputes</strong> — to detect and sync
          disputes so we can prepare a response before the deadline.
        </li>
        <li>
          <strong>read_shopify_payments_dispute_evidences</strong> — to read the
          current evidence Shopify holds for a dispute.
        </li>
        <li>
          <strong>write_shopify_payments_dispute_evidences</strong> — to save or
          submit a rebuttal to Shopify after you approve it.
        </li>
      </ul>

      <h2>What we store</h2>
      <ul>
        <li>
          Your shop&apos;s domain, name and email address, plus your billing
          plan.
        </li>
        <li>
          Dispute records: the details Shopify sends about each dispute (reason,
          status, amounts, ids and deadlines).
        </li>
        <li>
          Evidence packs: an assembled snapshot of the disputed order, which
          includes the customer&apos;s name, email address, shipping and billing
          addresses, IP address, card brand and last four digits only, tracking
          numbers and carrier scan locations, the order note, checkout
          attributes and discount codes, timeline comments, a count of the customer&apos;s earlier orders, Shopify&apos;s
          fraud analysis, and where the customer came from before buying.
        </li>
        <li>
          Draft rebuttals and their version history, and any notes you add to a
          dispute.
        </li>
        <li>
          An activity log: an audit trail of syncs, drafted responses, edits and
          submissions.
        </li>
        <li>
          Session tokens, stored server side and tied to your Shopify session.
        </li>
      </ul>
      <p>
        Outcome benchmarks: we use anonymized, aggregated outcome counts (how
        many disputes of each reason were won or lost across stores) to show
        win rates, and only when at least five stores contribute. No store
        names, order details, customer details or amounts are shared.
      </p>

      <h2>AI drafting (Anthropic)</h2>
      <p>
        If you have AI drafts enabled, the evidence pack for a dispute and any
        notes you added to it are sent to Anthropic to have Claude draft a
        rebuttal. Shopify&apos;s fraud analysis and staff timeline comments are
        left out. This happens only for the dispute being drafted; per Anthropic&apos;s commercial terms the
        content is not used to train their models. When AI drafts are disabled,
        rebuttals are generated from templates on our own servers and nothing is
        sent to Anthropic.
      </p>

      <h2>Email (Resend)</h2>
      <p>
        If you turn on deadline alerts or the monthly summary, those emails are
        sent through Resend to the address you set. They contain your shop
        name, order numbers, amounts, dispute reasons and deadlines, and no
        customer details. When a bank decides a dispute, an outcome email with
        the same kind of details says whether it was won or lost.
      </p>

      <h2>Hosting</h2>
      <p>
        StorePilot is hosted on infrastructure provided by Fly.io or Render
        (depending on deployment), with data stored on a persistent volume in
        the deployment region.
      </p>

      <h2>Retention and deletion</h2>
      <ul>
        <li>
          Dispute data is kept while the app is installed on your shop.
        </li>
        <li>
          If a customer submits a <strong>customers/redact</strong> request, we
          scrub that customer&apos;s personal information from our evidence
          packs.
        </li>
        <li>
          If you uninstall the app, a <strong>shop/redact</strong> request
          deletes everything stored for your shop within 48 hours.
        </li>
        <li>
          If a customer submits a <strong>customers/data_request</strong>, we
          answer with what we hold about that customer.
        </li>
      </ul>

      <h2>What we don&apos;t do</h2>
      <p>
        We do not sell your data or your customers&apos; data, and we do not set
        tracking cookies beyond the session Shopify itself manages. The public
        demo sets one cookie, <code>sp_demo</code>, holding a random id so each
        visitor gets their own demo store. The demo store is deleted after a
        day without use. Closing the demo&apos;s guided tour sets a second
        cookie, <code>sp_tour</code>, that only remembers it is closed. We
        count a few demo events (opened, response submitted, install clicked)
        per day, with no IP address, browser details or cookie stored.
      </p>

      <h2>Security</h2>
      <p>
        All traffic uses TLS in transit, and session tokens are stored server
        side rather than in the browser.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If we change this policy, we will update this page and revise the
        &ldquo;Last updated&rdquo; date above.
      </p>

      <p>
        <a href="/">Back to StorePilot</a>
      </p>
    </main>
  );
}
