// Evidence packet PDF for one of the visitor's demo disputes (resource route).
import type { LoaderFunctionArgs } from "react-router";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { evidencePacketResponse } from "../lib/disputes/packet/packet.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const res = await evidencePacketResponse(await demoContext(request), params.id!);
  for (const cookie of demoHeaders(request).getSetCookie()) res.headers.append("Set-Cookie", cookie);
  return res;
};
