import type { LoaderFunctionArgs } from "react-router";
import { timingSafeEqual } from "node:crypto";
import { funnelReport } from "../lib/funnel.server";

// Internal report of the demo funnel: counts per kind per UTC day for the last
// 30 days, as JSON. Uses the same secret as /cron/deadlines: disabled (404)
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
  return Response.json(await funnelReport(), { headers: { "Cache-Control": "no-store" } });
};
