import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, redirect, useLoaderData } from "react-router";
import { DisputeView } from "../components/DisputeView";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { detailAction, detailLoader } from "../lib/handlers.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  try {
    return data(await detailLoader(await demoContext(request), params.id!), { headers: demoHeaders(request) });
  } catch (error) {
    // Stores reset and expire, and each visitor has their own: old or shared
    // links land on the inbox, not a 500.
    if (error instanceof Response && error.status === 404) throw redirect("/demo", { headers: demoHeaders(request) });
    throw error;
  }
};
export const action = async ({ request, params }: ActionFunctionArgs) =>
  data(await detailAction(await demoContext(request), params.id!, request), { headers: demoHeaders(request) });

export default function DemoDispute() {
  const data = useLoaderData<typeof loader>();
  return <DisputeView key={data.dispute.id} data={data} base="/demo" />;
}
