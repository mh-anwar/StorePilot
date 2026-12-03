// CSV export of the demo store's disputes (resource route).
import type { LoaderFunctionArgs } from "react-router";
import { demoContext } from "../lib/demo/demo.server";
import { disputesCsvExport } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => disputesCsvExport(await demoContext(), request);
