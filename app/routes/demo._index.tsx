import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, redirect, useLoaderData } from "react-router";
import { Inbox } from "../components/Inbox";
import {
  DEMO_DRAFT_LIMIT_MESSAGE,
  demoContext,
  demoDisputeForReason,
  demoDraftLimitReached,
  demoHeaders,
} from "../lib/demo/demo.server";
import { inboxAction, inboxLoader } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const ctx = await demoContext(request);
  // Links from guides and tools (lib/demo/links.ts demoLinkFor) open the
  // dispute with that reason; with no match the visitor gets the inbox.
  const url = new URL(request.url);
  const reason = url.searchParams.get("reason");
  if (reason) {
    const id = await demoDisputeForReason(ctx, reason);
    if (id) return redirect(`/demo/disputes/${id}`, { headers: demoHeaders(request) });
  }
  return data(await inboxLoader(ctx, request), { headers: demoHeaders(request) });
};
export const action = async ({ request }: ActionFunctionArgs) => {
  const ctx = await demoContext(request);
  const intent = String((await request.clone().formData()).get("intent") ?? "");
  if (intent === "prepare_all" && (await demoDraftLimitReached(ctx))) {
    return data({ ok: false as const, error: DEMO_DRAFT_LIMIT_MESSAGE }, { headers: demoHeaders(request) });
  }
  return data(await inboxAction(ctx, request), { headers: demoHeaders(request) });
};

export default function DemoInbox() {
  return <Inbox data={useLoaderData<typeof loader>()} base="/demo" />;
}
