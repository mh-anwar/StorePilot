import type { LoaderFunctionArgs } from "react-router";
import { data, useLoaderData } from "react-router";
import { InsightsView } from "../components/InsightsView";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { insightsLoader } from "../lib/disputes/insights.server";

export const loader = async ({ request }: LoaderFunctionArgs) =>
  data(await insightsLoader(await demoContext(request)), { headers: demoHeaders(request) });

export default function DemoInsights() {
  const insights = useLoaderData<typeof loader>();
  return <InsightsView data={insights} base="/demo" />;
}
