import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { InsightsView } from "../components/InsightsView";
import { adminContext } from "../lib/app-context.server";
import { insightsLoader } from "../lib/disputes/insights.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return insightsLoader(ctx);
};

export default function Insights() {
  const data = useLoaderData<typeof loader>();
  return <InsightsView data={data} base="/app" />;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
