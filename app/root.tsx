import type { ReactNode } from "react";
import type { MetaFunction } from "react-router";
import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteError,
} from "react-router";
import { demoEnabled } from "./lib/demo/visitor";
import { errorMessage } from "./lib/error-page";
import { appStoreUrl, type PublicSite } from "./lib/public-site";
import { shopifyConfigured } from "./shopify.server";

/** Server facts the public pages' buttons depend on (lib/public-site.ts). Environment only, no database. */
export const loader = () => {
  const site: PublicSite = { demo: demoEnabled(), installsOpen: shopifyConfigured, appStoreUrl: appStoreUrl() };
  return { site };
};

// The environment doesn't change while the server runs.
export const shouldRevalidate = () => false;

export const meta: MetaFunction = ({ error }) =>
  error ? [{ title: "Something went wrong | StorePilot" }, { name: "robots", content: "noindex" }] : [];

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link rel="stylesheet" href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

/**
 * Last line of defence for anything a route doesn't handle itself: a plain
 * message and a way back, never a stack trace. Public pages have their own
 * styled 404 ($.tsx, guides and reason codes) and the demo its own boundary.
 */
export function ErrorBoundary() {
  const error = useRouteError();
  const { pathname, search } = useLocation();
  const { status, message } = errorMessage(error);
  const inApp = pathname === "/app" || pathname.startsWith("/app/");
  const link = { color: "#005bd3", marginRight: 16 };
  return (
    <main
      style={{
        maxWidth: 560,
        margin: "0 auto",
        padding: "64px 24px",
        font: "16px/1.5 Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        color: "#1a1a1a",
      }}
    >
      <p style={{ color: "#616161", margin: "0 0 8px" }}>{status === 404 ? "Page not found" : `Error ${status}`}</p>
      <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>{status === 404 ? "This page doesn't exist" : "Something went wrong"}</h1>
      <p style={{ margin: "0 0 24px" }}>{message}</p>
      <p>
        <a style={link} href={pathname + search}>
          {inApp ? "Reload" : "Try again"}
        </a>
        {inApp ? (
          // Keep the shop/host parameters: the embedded app needs them to sign in again.
          <a style={link} href={`/app${search}`}>
            Back to disputes
          </a>
        ) : (
          <>
            <a style={link} href="/">
              Back to StorePilot
            </a>
            <a style={link} href="/guides">
              Chargeback guides
            </a>
          </>
        )}
      </p>
    </main>
  );
}
