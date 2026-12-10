// CSV export of the shop's practice store (resource route). Sample data only.
import type { LoaderFunctionArgs } from "react-router";
import { adminContext } from "../lib/app-context.server";
import { practiceContext } from "../lib/demo/demo.server";
import { disputesCsvExport } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx } = await adminContext(request);
  return disputesCsvExport(await practiceContext(ctx.shop.domain), request);
};
