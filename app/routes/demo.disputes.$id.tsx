import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, redirect, useLoaderData } from "react-router";
import { DisputeView } from "../components/DisputeView";
import {
  DEMO_DRAFT_LIMIT_MESSAGE,
  demoContext,
  demoDraftLimitReached,
  demoHeaders,
  noteDemoDisputeViewed,
} from "../lib/demo/demo.server";
import { detailAction, detailLoader } from "../lib/handlers.server";

/** Dispute page actions that write a new draft version. */
const WRITES_DRAFT = new Set(["prepare", "draft", "save", "save_shopify", "submit"]);

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  try {
    const ctx = await demoContext(request);
    const page = await detailLoader(ctx, params.id!);
    noteDemoDisputeViewed(ctx, params.id!);
    return data(page, { headers: demoHeaders(request) });
  } catch (error) {
    // Stores reset and expire, and each visitor has their own: old or shared
    // links land on the inbox, not a 500.
    if (error instanceof Response && error.status === 404) throw redirect("/demo", { headers: demoHeaders(request) });
    throw error;
  }
};
export const action = async ({ request, params }: ActionFunctionArgs) => {
  const ctx = await demoContext(request);
  // Each edit adds a draft version; a public demo store can't grow without end.
  const intent = String((await request.clone().formData()).get("intent") ?? "");
  if (WRITES_DRAFT.has(intent) && (await demoDraftLimitReached(ctx))) {
    return data({ ok: false as const, error: DEMO_DRAFT_LIMIT_MESSAGE }, { headers: demoHeaders(request) });
  }
  return data(await detailAction(ctx, params.id!, request), { headers: demoHeaders(request) });
};

export default function DemoDispute() {
  const data = useLoaderData<typeof loader>();
  return <DisputeView key={data.dispute.id} data={data} base="/demo" />;
}
