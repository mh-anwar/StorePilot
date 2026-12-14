import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { RouteErrorPage } from "../components/AppErrorPage";
import { DisputeView } from "../components/DisputeView";
import { adminContext } from "../lib/app-context.server";
import { detailAction, detailLoader } from "../lib/handlers.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return detailLoader(ctx, params.id!);
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return detailAction(ctx, params.id!, request);
};

export default function DisputePage() {
  const data = useLoaderData<typeof loader>();
  return <DisputeView key={data.dispute.id} data={data} base="/app" />;
}

/** A stale link (deadline email, bookmark) to a dispute that's gone lands here, inside the app. */
export function ErrorBoundary() {
  return (
    <RouteErrorPage
      notFound={{
        heading: "This dispute isn't in StorePilot any more",
        text: "It may have been erased at the customer's request, or the link is from another store. Your other disputes are on the Disputes page.",
      }}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
