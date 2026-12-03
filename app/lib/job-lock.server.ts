// A database lease so a background job runs in one place at a time.
//
// StorePilot normally runs as one instance, but a deploy can briefly overlap
// two (old and new), and /cron/deadlines can fire while the in-process hourly
// timer is mid-run. Emails must not go out twice, so the email run takes this
// lease first and skips when someone else holds it.
//
// The lease is a JobLock row: name, holder, expiresAt. Taking it is one atomic
// statement either way:
//   - the row exists but has expired: UPDATE ... WHERE expiresAt <= now
//   - no row yet: INSERT, which fails on the primary key if another holder won
// SQLite serializes writes, so of two racing callers exactly one succeeds.
// A crashed holder never releases, which is why the lease expires; the TTL is
// longer than a normal run and the holder extends it while it works.
//
// Each acquisition gets its own holder id, so two runs inside one process (the
// timer and the cron route) also exclude each other. Expiry compares clocks,
// so instances sharing a database need roughly synced clocks (NTP is plenty
// for a 15 minute lease).

import { randomUUID } from "node:crypto";
import prisma from "../db.server";

export const DEFAULT_LEASE_MS = 15 * 60 * 1000;

export interface Lease {
  name: string;
  holder: string;
  expiresAt: Date;
  /**
   * Pushes the expiry out again. Returns false when the lease was lost (it
   * expired and another holder took it), in which case the caller must stop.
   * With `ifOlderThanMs`, only writes when that long has passed since the last
   * extension (or the lease has expired by this process's clock), so it is
   * cheap to call in a loop.
   */
  extend(opts?: { ifOlderThanMs?: number }): Promise<boolean>;
  /** Gives the lease up. Only deletes the row if this holder still owns it. */
  release(): Promise<void>;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

/** Tries to take the lease. Returns null when someone else holds an unexpired one. */
export async function acquireLease(
  name: string,
  opts: { ttlMs?: number; now?: () => Date; holder?: string } = {},
): Promise<Lease | null> {
  const ttlMs = opts.ttlMs ?? DEFAULT_LEASE_MS;
  const clock = opts.now ?? (() => new Date());
  const holder = opts.holder ?? `${process.pid}:${randomUUID()}`;
  const now = clock();
  const expiresAt = new Date(now.getTime() + ttlMs);

  // Take over an expired lease.
  const taken = await prisma.jobLock.updateMany({
    where: { name, expiresAt: { lte: now } },
    data: { holder, acquiredAt: now, expiresAt },
  });
  if (taken.count !== 1) {
    // No row, or someone holds it. Insert; the primary key decides races.
    try {
      await prisma.jobLock.create({ data: { name, holder, acquiredAt: now, expiresAt } });
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }

  let lastExtended = now;
  const lease: Lease = {
    name,
    holder,
    expiresAt,
    async extend({ ifOlderThanMs } = {}) {
      const at = clock();
      // Skipping the write is only safe while the lease is still ours by the
      // clock: nobody can take an unexpired lease. Past expiry, always check.
      const recent = ifOlderThanMs !== undefined && at.getTime() - lastExtended.getTime() < ifOlderThanMs;
      if (recent && at < lease.expiresAt) return true;
      const next = new Date(at.getTime() + ttlMs);
      const r = await prisma.jobLock.updateMany({ where: { name, holder }, data: { expiresAt: next } });
      if (r.count !== 1) return false;
      lastExtended = at;
      lease.expiresAt = next;
      return true;
    },
    async release() {
      await prisma.jobLock.deleteMany({ where: { name, holder } });
    },
  };
  return lease;
}

export type LockedResult<T> = { ran: true; value: T } | { ran: false; heldBy: string | null };

/** Runs `fn` while holding the lease, or returns `{ ran: false }` if it's taken. */
export async function withJobLock<T>(
  name: string,
  fn: (lease: Lease) => Promise<T>,
  opts: { ttlMs?: number; now?: () => Date } = {},
): Promise<LockedResult<T>> {
  const lease = await acquireLease(name, opts);
  if (!lease) {
    const row = await prisma.jobLock.findUnique({ where: { name } }).catch(() => null);
    return { ran: false, heldBy: row?.holder ?? null };
  }
  try {
    return { ran: true, value: await fn(lease) };
  } finally {
    await lease.release().catch((error) => console.error(`[lock] release ${name} failed`, error));
  }
}
