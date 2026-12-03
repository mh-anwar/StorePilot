// CSV export of the visitor's demo store's disputes (resource route).
import type { LoaderFunctionArgs } from "react-router";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { disputesCsvExport } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const res = await disputesCsvExport(await demoContext(request), request);
  for (const cookie of demoHeaders(request).getSetCookie()) res.headers.append("Set-Cookie", cookie);
  return res;
};
