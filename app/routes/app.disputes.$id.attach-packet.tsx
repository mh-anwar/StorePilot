// "Attach to Shopify dispute" for the evidence packet (resource route).
// GET: whether the button shows (ATTACH_PACKET=on) and whether it can be used.
// POST: attaches the PDF to the dispute's evidence in Shopify. Never submits.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { adminContext } from "../lib/app-context.server";
import { attachPacketAction, attachPacketStatus } from "../lib/disputes/attach.server";

const noStore = { headers: { "Cache-Control": "private, no-store" } };

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return Response.json(await attachPacketStatus(ctx, params.id!), noStore);
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const { ctx } = await adminContext(request);
  return Response.json(await attachPacketAction(ctx, params.id!), noStore);
};
