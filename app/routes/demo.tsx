// The public demo: the same screens as the embedded app, outside Shopify
// admin, on a seeded store with a mocked Admin API.
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { data, Form, Outlet, useLoaderData, useLocation } from "react-router";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";

const DEMO_TITLE = "StorePilot demo: answer Shopify chargebacks on a sample store";
const DEMO_DESCRIPTION =
  "Try StorePilot without installing: a sample store with ten Shopify Payments disputes. See the evidence, the fight or accept call, and the drafted response.";

// Meta only: this layout's loader has no public origin, so there's no canonical link here.
export const meta: MetaFunction = () => [
  { title: DEMO_TITLE },
  { name: "description", content: DEMO_DESCRIPTION },
  { property: "og:title", content: DEMO_TITLE },
  { property: "og:description", content: DEMO_DESCRIPTION },
  { property: "og:type", content: "website" },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const ctx = await demoContext(request);
  return data({ shopName: ctx.shop.name ?? "Demo store", plan: ctx.shop.plan }, { headers: demoHeaders(request) });
};

const NAV = [
  { href: "/demo", label: "Disputes" },
  { href: "/demo/settings", label: "Settings" },
  { href: "/demo/billing", label: "Plans" },
];

export default function DemoLayout() {
  const { shopName } = useLoaderData<typeof loader>();
  const { pathname, search } = useLocation();
  // ?listing=1 drops the demo bar so App Store screenshots show only the app's
  // own screens (scripts/listing-screenshots.ts). Read from the URL on the
  // server and the client alike, so there is no hydration flash.
  const listing = new URLSearchParams(search).get("listing") === "1";
  return (
    <>
      <script src="https://cdn.shopify.com/shopifycloud/polaris.js" />
      <style>{`
        body { margin: 0; background: #f1f1f1; }
        .sp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; padding: 10px 20px; background: #1a1a1a; color: #e3e3e3; font: 13px/1.4 Inter, system-ui, sans-serif; }
        .sp-bar strong { color: #fff; font-size: 14px; }
        .sp-bar a { color: #e3e3e3; text-decoration: none; padding: 4px 8px; border-radius: 6px; }
        .sp-bar a[aria-current=page], .sp-bar a:hover { background: #303030; color: #fff; }
        .sp-bar .sp-grow { flex: 1; }
        .sp-bar button { font: inherit; color: #1a1a1a; background: #e3e3e3; border: 0; border-radius: 6px; padding: 5px 10px; cursor: pointer; }
        .sp-bar button:hover { background: #fff; }
        .sp-bar form { display: inline; }
        .sp-note { color: #b5b5b5; }
      `}</style>
      {listing ? null : (
        <nav className="sp-bar" aria-label="Demo">
          <strong>StorePilot</strong>
          <span className="sp-note">{`Demo store · ${shopName}`}</span>
          {NAV.map((n) => (
            <a key={n.href} href={n.href} aria-current={pathname === n.href ? "page" : undefined}>
              {n.label}
            </a>
          ))}
          <span className="sp-grow" />
          <Form method="post" action="/demo/simulate">
            <button name="intent" value="new_dispute">Simulate a new dispute</button>
          </Form>
          <Form method="post" action="/demo/simulate">
            <button name="intent" value="decide">Simulate bank decisions</button>
          </Form>
          <Form method="post" action="/demo/simulate">
            <button name="intent" value="reset">Reset demo</button>
          </Form>
        </nav>
      )}
      <Outlet />
    </>
  );
}
