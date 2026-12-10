// Evidence packet PDF for a practice dispute (resource route). Sample data only.
import type { LoaderFunctionArgs } from "react-router";
import { adminContext } from "../lib/app-context.server";
import { practiceContext } from "../lib/demo/demo.server";
import { evidencePacketResponse } from "../lib/disputes/packet/packet.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return evidencePacketResponse(await practiceContext(ctx.shop.domain), params.id!);
};
