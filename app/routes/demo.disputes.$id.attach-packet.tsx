// The demo's twin of app.disputes.$id.attach-packet: same handlers, run
// against the visitor's demo store and its in-memory Shopify.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { attachPacketAction, attachPacketStatus } from "../lib/disputes/attach.server";

function json(request: Request, body: unknown) {
  const res = Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  for (const cookie of demoHeaders(request).getSetCookie()) res.headers.append("Set-Cookie", cookie);
  return res;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) =>
  json(request, await attachPacketStatus(await demoContext(request), params.id!));

export const action = async ({ request, params }: ActionFunctionArgs) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  return json(request, await attachPacketAction(await demoContext(request), params.id!));
};
