// CSV export of the store's disputes (resource route), for bookkeeping.
import type { LoaderFunctionArgs } from "react-router";
import { adminContext } from "../lib/app-context.server";
import { disputesCsvExport } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return disputesCsvExport(ctx, request);
};
