// The public demo: the same screens as the embedded app, outside Shopify
// admin, on a seeded store with a mocked Admin API. The bar plays Shopify's
// and the bank's part and links to install; the tour strip under it walks a
// visitor from the inbox to a decided dispute (lib/demo/tour.ts).
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useEffect, type ReactNode } from "react";
import { data, Form, Outlet, useLoaderData, useLocation, useRouteError } from "react-router";
import { PLANS } from "../lib/billing/plans";
import { demoContext, demoHeaders, demoIsFull, demoTourFacts } from "../lib/demo/demo.server";
import { HANDSHAKE_PARAM } from "../lib/demo/links";
import { demoNoticeText } from "../lib/demo/notices";
import { tourFor, tourHidden, type TourFacts } from "../lib/demo/tour";
import { errorMessage } from "../lib/error-page";
import { pageMeta, publicOrigin } from "../lib/seo";

const DEMO_TITLE = "StorePilot demo: answer Shopify chargebacks on a sample store";
const DEMO_DESCRIPTION =
  "Try StorePilot without installing: a sample store with ten Shopify Payments disputes. See the evidence, the fight or accept call, and the drafted response.";

// One page for search: /demo, canonical to itself. The pages under it are a
// visitor's own sample data (ids change when a store is reseeded), so they
// are noindex and robots.txt keeps crawlers out of /demo/.
export const meta: MetaFunction<typeof loader> = ({ data, location }) => [
  ...pageMeta({ title: DEMO_TITLE, description: DEMO_DESCRIPTION, path: "/demo", origin: data?.origin }),
  ...(location.pathname.replace(/\/$/, "") === "/demo" ? [] : [{ name: "robots", content: "noindex" }]),
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const ctx = await demoContext(request);
  const hidden = tourHidden(request.headers.get("Cookie"));
  return data(
    {
      origin: publicOrigin(request),
      shopName: ctx.shop.name ?? "Demo store",
      plan: ctx.shop.plan,
      full: demoIsFull(ctx),
      tour: hidden ? null : await demoTourFacts(ctx),
    },
    { headers: demoHeaders(request) },
  );
};

const NAV = [
  { href: "/demo", label: "Disputes" },
  { href: "/demo/insights", label: "Insights" },
  { href: "/demo/settings", label: "Settings" },
  { href: "/demo/billing", label: "Plans" },
];

/** The bar's demo controls: they play Shopify's and the bank's part. */
const CONTROLS = [
  { intent: "new_dispute", label: "Pretend a new chargeback arrives", tip: "Adds a dispute the way Shopify would send it." },
  { intent: "decide", label: "Skip ahead: the bank decides", tip: "Every submitted response gets its ruling. Strong cases win." },
  { intent: "reset", label: "Start over", tip: "Throws away your changes and reloads the demo store." },
];

const FULL_TIP = "This demo store holds as many disputes as it can. Start over to add more.";
const RESET_CONFIRM = "Start over? Your edits, submissions and plan changes in this demo store will be thrown away.";

const INSTALL_HREF = "/demo/install";

function priceLine(): string {
  return Object.values(PLANS)
    .map((p) => (p.priceUsd ? `${p.label} $${p.priceUsd}/month` : `${p.label} (${p.packsPerMonth} packs a month)`))
    .join(" · ");
}

function TourStrip({ facts, pathname, back }: { facts: TourFacts; pathname: string; back: string }) {
  const tour = tourFor(facts, pathname);
  return (
    <section className="sp-tour" aria-label="Guided tour">
      <div className="sp-tour-head">
        <strong>{tour.done ? "Guided tour: done" : `Guided tour · step ${(tour.current ?? 0) + 1} of ${tour.steps.length}`}</strong>
        <Form method="post" action="/demo/simulate" className="sp-tour-close">
          <input type="hidden" name="back" value={back} />
          <button name="intent" value="hide_tour" aria-label="Close the guided tour">
            Close
          </button>
        </Form>
      </div>
      {tour.done ? (
        <div className="sp-tour-done">
          <p>
            <strong>That&apos;s the whole loop. Install on your store.</strong>{" "}
            {tour.outcome === "WON"
              ? "The bank ruled for you: the money stays with the store."
              : "The bank ruled against this one. StorePilot tells you up front which cases are worth fighting."}
          </p>
          <p className="sp-tour-help">{`Plans: ${priceLine()}. Billed through Shopify, cancel any time.`}</p>
          <a className="sp-install" href={`${INSTALL_HREF}?from=tour`} rel="nofollow">
            Install on my store
          </a>
        </div>
      ) : (
        <ol className="sp-steps">
          {tour.steps.map((s, i) => (
            <li key={s.key} className={`sp-step sp-${s.state}`} aria-current={s.state === "current" ? "step" : undefined}>
              <span className="sp-mark" aria-hidden="true">
                {s.state === "done" ? "✓" : i + 1}
              </span>
              <span>
                {s.state === "current" && s.href ? <a href={s.href}>{s.title}</a> : s.title}
                {s.state === "done" ? <span className="sp-sr"> (done)</span> : null}
                {s.state === "current" ? <span className="sp-tour-help">{s.help}</span> : null}
                {s.state === "current" && tour.showDecide ? (
                  <Form method="post" action="/demo/simulate" className="sp-tour-act">
                    <input type="hidden" name="back" value={back} />
                    <button name="intent" value="decide">
                      Skip ahead: the bank decides
                    </button>
                  </Form>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The demo's look: the bar, the tour strip and the error page share it. */
function DemoStyles() {
  return (
    <style>{`
        body { margin: 0; background: #f1f1f1; }
        .sp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 10px 20px; background: #1a1a1a; color: #e3e3e3; font: 13px/1.4 Inter, system-ui, sans-serif; }
        .sp-bar strong { color: #fff; font-size: 14px; }
        .sp-bar a { color: #e3e3e3; text-decoration: none; padding: 4px 8px; border-radius: 6px; }
        .sp-bar a[aria-current=page], .sp-bar a:hover { background: #303030; color: #fff; }
        .sp-bar .sp-grow { flex: 1; }
        .sp-bar button { font: inherit; color: #1a1a1a; background: #e3e3e3; border: 0; border-radius: 6px; padding: 5px 10px; cursor: pointer; }
        .sp-bar button:hover { background: #fff; }
        .sp-bar form { display: inline; }
        .sp-note { color: #b5b5b5; }
        .sp-ctl { position: relative; display: inline-block; }
        .sp-tip { display: none; position: absolute; top: calc(100% + 6px); right: 0; z-index: 10; width: max-content; max-width: 260px; padding: 6px 8px; border-radius: 6px; background: #303030; color: #fff; font-size: 12px; }
        .sp-ctl:hover .sp-tip, .sp-ctl:focus-within .sp-tip { display: block; }
        .sp-bar a.sp-install, .sp-tour a.sp-install { background: #008060; color: #fff; font-weight: 600; padding: 6px 12px; }
        .sp-bar a.sp-install:hover, .sp-tour a.sp-install:hover { background: #006e52; }
        .sp-tour { margin: 0; padding: 10px 20px; background: #fff; border-bottom: 1px solid #e3e3e3; font: 13px/1.4 Inter, system-ui, sans-serif; color: #303030; }
        .sp-tour-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
        .sp-tour button { font: inherit; border: 1px solid #c9c9c9; background: #fff; border-radius: 6px; padding: 3px 10px; cursor: pointer; }
        .sp-tour button:hover { background: #f1f1f1; }
        .sp-steps { display: flex; flex-wrap: wrap; gap: 8px 24px; margin: 0; padding: 0; list-style: none; }
        .sp-step { display: flex; gap: 8px; align-items: flex-start; max-width: 340px; color: #616161; }
        .sp-step.sp-current { color: #1a1a1a; font-weight: 600; }
        .sp-step.sp-done { color: #616161; }
        .sp-mark { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: #e3e3e3; font-size: 12px; }
        .sp-current .sp-mark { background: #1a1a1a; color: #fff; }
        .sp-done .sp-mark { background: #008060; color: #fff; }
        .sp-tour a { color: #005bd3; }
        .sp-tour-help { display: block; font-weight: 400; color: #616161; }
        .sp-tour-act { margin-top: 6px; }
        .sp-tour-done p { margin: 0 0 6px; }
        .sp-tour-done a.sp-install { display: inline-block; text-decoration: none; border-radius: 6px; }
        .sp-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
        .sp-bar button:disabled { opacity: 0.55; cursor: not-allowed; }
        .sp-notice { margin: 0; padding: 8px 20px; background: #fff4d4; color: #4f4700; border-bottom: 1px solid #e3e3e3; font: 13px/1.4 Inter, system-ui, sans-serif; }
        .sp-error { max-width: 560px; margin: 0 auto; padding: 48px 24px; font: 15px/1.5 Inter, system-ui, sans-serif; color: #1a1a1a; }
        .sp-error h1 { font-size: 22px; margin: 0 0 12px; }
        .sp-error a { color: #005bd3; margin-right: 16px; }
        @media (max-width: 640px) { .sp-bar, .sp-tour { padding: 10px 16px; } .sp-tip { right: auto; left: 0; } }
      `}</style>
  );
}

function DemoFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <script src="https://cdn.shopify.com/shopifycloud/polaris.js" />
      <DemoStyles />
      {children}
    </>
  );
}

export default function DemoLayout() {
  const { shopName, tour, full } = useLoaderData<typeof loader>();
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  // ?listing=1 drops the demo bar and tour so App Store screenshots show only
  // the app's own screens (scripts/listing-screenshots.ts). Read from the URL
  // on the server and the client alike, so there is no hydration flash.
  const listing = params.get("listing") === "1";
  const notice = demoNoticeText(params.get("notice"));
  params.delete("notice");
  params.delete(HANDSHAKE_PARAM);
  // The first visit's cookie redirect leaves ?sp_c= in the address bar; tidy it away.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(HANDSHAKE_PARAM)) return;
    url.searchParams.delete(HANDSHAKE_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  const rest = params.toString();
  const back = pathname + (rest ? `?${rest}` : "");
  return (
    <DemoFrame>
      {listing ? null : (
        <>
          <nav className="sp-bar" aria-label="Demo">
            <strong>StorePilot</strong>
            <span className="sp-note">{`Demo store · ${shopName}`}</span>
            {NAV.map((n) => (
              <a key={n.href} href={n.href} aria-current={pathname === n.href ? "page" : undefined}>
                {n.label}
              </a>
            ))}
            <span className="sp-grow" />
            {CONTROLS.map((c) => {
              const disabled = c.intent === "new_dispute" && full;
              return (
                <span key={c.intent} className="sp-ctl">
                  <Form
                    method="post"
                    action="/demo/simulate"
                    onSubmit={(e) => {
                      // Touch screens never see the tooltip's warning, so ask first.
                      if (c.intent === "reset" && !window.confirm(RESET_CONFIRM)) e.preventDefault();
                    }}
                  >
                    <input type="hidden" name="back" value={back} />
                    <button name="intent" value={c.intent} aria-describedby={`sp-tip-${c.intent}`} disabled={disabled || undefined}>
                      {c.label}
                    </button>
                  </Form>
                  <span className="sp-tip" role="tooltip" id={`sp-tip-${c.intent}`}>
                    {disabled ? FULL_TIP : c.tip}
                  </span>
                </span>
              );
            })}
            {tour ? null : (
              <Form method="post" action="/demo/simulate">
                <input type="hidden" name="back" value={back} />
                <button name="intent" value="show_tour">
                  Show the tour
                </button>
              </Form>
            )}
            <a className="sp-install" href={`${INSTALL_HREF}?from=bar`} rel="nofollow">
              Install on my store
            </a>
          </nav>
          {notice ? (
            <p className="sp-notice" role="status">
              {notice}
            </p>
          ) : null}
          {tour ? <TourStrip facts={tour} pathname={pathname} back={back} /> : null}
        </>
      )}
      <Outlet />
    </DemoFrame>
  );
}

/**
 * The demo's own error page: "The demo is busy. Try again in a minute." and
 * the other messages demoContext throws, in the demo's colours, with a retry,
 * a way to install and a way back. Never a stack trace.
 */
export function ErrorBoundary() {
  const { status, message } = errorMessage(useRouteError());
  const { pathname, search } = useLocation();
  return (
    <DemoFrame>
      <nav className="sp-bar" aria-label="Demo">
        <strong>StorePilot</strong>
        <span className="sp-note">Demo</span>
        <span className="sp-grow" />
        <a className="sp-install" href={`${INSTALL_HREF}?from=bar`} rel="nofollow">
          Install on my store
        </a>
      </nav>
      <main className="sp-error">
        <h1>{status === 503 ? "The demo is busy" : status === 404 ? "Not here" : "The demo hit a problem"}</h1>
        <p>{message}</p>
        <p>
          <a href={pathname + search}>Try again</a>
          <a href="/">Back to StorePilot</a>
          <a href="/guides">Chargeback guides</a>
        </p>
      </main>
    </DemoFrame>
  );
}
