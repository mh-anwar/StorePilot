// Evidence packet PDF for one dispute (resource route), to upload in
// Shopify's dispute page as a supporting document.
import type { LoaderFunctionArgs } from "react-router";
import { adminContext } from "../lib/app-context.server";
import { evidencePacketResponse } from "../lib/disputes/packet/packet.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return evidencePacketResponse(ctx, params.id!);
};
