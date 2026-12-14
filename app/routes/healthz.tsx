import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { alertHealth, type AlertHealth } from "../lib/alerts/deadlines.server";
import { queueStats } from "../lib/jobs/queue.server";

// Liveness/readiness probe used by Fly and Render. Also confirms the SQLite
// database on /data is reachable, since Prisma only opens it lazily.
// `jobs` is counts only (no shops, no payloads): how many jobs wait, run or
// failed, and how late the oldest waiting one is. A backed-up queue doesn't
// fail the probe; restarting wouldn't help it.
// `alerts` says whether deadline emails are going out: how many are owed for
// over two hours, and to how many shops (counts only). That doesn't fail the
// probe either (a restart won't fix a revoked email key), but an uptime
// monitor pointed at /healthz?strict=1 gets a 503 while any are overdue.

// Polled every few seconds; the alert count only needs to be roughly fresh.
const ALERTS_TTL_MS = 60_000;
let alertsCache: { at: number; value: AlertHealth } | null = null;
async function cachedAlertHealth(): Promise<AlertHealth | null> {
  if (alertsCache && Date.now() - alertsCache.at < ALERTS_TTL_MS) return alertsCache.value;
  const value = await alertHealth().catch(() => null);
  if (value) alertsCache = { at: Date.now(), value };
  return value;
}

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
  const [jobs, alerts] = await Promise.all([queueStats().catch(() => null), cachedAlertHealth()]);
  const failing = Boolean(alerts && alerts.overdue > 0);
  const strict = new URL(request.url).searchParams.get("strict") === "1";
  return Response.json(
    { ok: !(strict && failing), ...(jobs ? { jobs } : {}), ...(alerts ? { alerts } : {}) },
    { status: strict && failing ? 503 : 200 },
  );
}
