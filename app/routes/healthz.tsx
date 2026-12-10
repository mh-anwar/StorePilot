import prisma from "../db.server";
import { queueStats } from "../lib/jobs/queue.server";

// Liveness/readiness probe used by Fly and Render. Also confirms the SQLite
// database on /data is reachable, since Prisma only opens it lazily.
// `jobs` is counts only (no shops, no payloads): how many jobs wait, run or
// failed, and how late the oldest waiting one is. A backed-up queue doesn't
// fail the probe; restarting wouldn't help it.
export async function loader() {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
  const jobs = await queueStats().catch(() => null);
  return Response.json({ ok: true, ...(jobs ? { jobs } : {}) });
}
