// Error pages inside the embedded app. A route under /app that fails (a stale
// link to a dispute that is gone, a loader error, a crash while rendering, a
// dropped request) shows a plain page with a way back, inside the app's nav,
// instead of React Router's stack trace. Never prints the error itself.
//
// Shopify's own thrown responses (auth, re-auth, the bounce page) still go to
// boundary.error, which renders them as Shopify expects.

import { isRouteErrorResponse, useRouteError, useRouteLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { AppNav } from "./AppNav";

/** For a child route of /app: renders inside the app's nav and chrome. */
export function RouteErrorPage({ base = "/app", notFound }: { base?: string; notFound?: { heading: string; text: string } }) {
  const error = useRouteError();
  if (isShopifyResponse(error)) return boundary.error(error);
  return <ErrorPage error={error} base={base} notFound={notFound} />;
}

/** For app.tsx: the layout itself is replaced, so it puts the nav back when the app's loader got that far. */
export function AppErrorBoundary() {
  const error = useRouteError();
  const app = useRouteLoaderData<{ apiKey: string }>("routes/app");
  if (isShopifyResponse(error)) return boundary.error(error);
  if (!app?.apiKey) {
    // The app's own loader failed: no App Bridge to render with.
    return (
      <main>
        <h1>Something went wrong</h1>
        <p>StorePilot couldn&apos;t load. Reload the page, or open StorePilot again from your Shopify admin.</p>
      </main>
    );
  }
  return (
    <AppProvider apiKey={app.apiKey}>
      <AppNav />
      <ErrorPage error={error} base="/app" />
    </AppProvider>
  );
}

/** Anything thrown as a Response other than our own 404s comes from Shopify's auth and must keep its handling. */
function isShopifyResponse(error: unknown): boolean {
  return isRouteErrorResponse(error) && error.status !== 404;
}

function ErrorPage({ error, base, notFound }: { error: unknown; base: string; notFound?: { heading: string; text: string } }) {
  const missing = isRouteErrorResponse(error) && error.status === 404;
  if (!missing) console.error("[app] page error", error);
  const heading = missing ? (notFound?.heading ?? "This page isn't in StorePilot") : "Something went wrong";
  const text = missing
    ? (notFound?.text ?? "The link may be old. Everything StorePilot has is on the Disputes page.")
    : "StorePilot couldn't show this page. Anything you saved is safe. Reload to try again; if it keeps happening, go back to your disputes.";
  return (
    <s-page heading={heading}>
      <s-section>
        <s-stack gap="base">
          <s-paragraph>{text}</s-paragraph>
          <s-stack direction="inline" gap="small-200">
            <s-button variant="primary" href={base}>
              Back to disputes
            </s-button>
            {missing ? null : <s-button onClick={() => window.location.reload()}>Reload</s-button>}
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}
