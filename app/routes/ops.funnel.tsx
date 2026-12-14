import type { LoaderFunctionArgs } from "react-router";
import { timingSafeEqual } from "node:crypto";
import { appCohortsCsv, appFunnelReport, funnelReport } from "../lib/funnel.server";

// Internal funnel report as JSON. Top level: the demo funnel, counts per kind
// per UTC day for the last 30 days, plus distinct visitors per kind (use
// these for conversion rates) and counts by where each event came from. `app`: weekly install
// cohorts of real stores and all-time totals (lib/funnel.server.ts
// appFunnelReport). `?format=csv` returns only the cohort table. Uses the same secret as /cron/deadlines: disabled (404)
// unless CRON_SECRET is set; callers send `Authorization: Bearer <CRON_SECRET>`.

function authorized(request: Request, secret: string): boolean {
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("Not found", { status: 404 });
  if (!authorized(request, secret)) return new Response("Unauthorized", { status: 401 });
  const now = new Date();
  if (new URL(request.url).searchParams.get("format") === "csv") {
    return new Response(appCohortsCsv(await appFunnelReport(now)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="storepilot-cohorts.csv"',
        "Cache-Control": "no-store",
      },
    });
  }
  const [demo, app] = await Promise.all([funnelReport(now), appFunnelReport(now)]);
  return Response.json({ ...demo, app }, { headers: { "Cache-Control": "no-store" } });
};
