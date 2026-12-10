import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient;
  // eslint-disable-next-line no-var
  var sqliteReadyGlobal: Promise<void> | undefined;
}

if (process.env.NODE_ENV !== "production") {
  if (!global.prismaGlobal) {
    global.prismaGlobal = new PrismaClient();
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient();

/** 5 s: long enough to wait out another write, short enough that a stuck request fails visibly. */
export const SQLITE_BUSY_TIMEOUT_MS = 5000;

/**
 * SQLite tuning, once per process:
 * - WAL lets readers keep reading while a webhook or the hourly run writes, and
 *   is stored in the database file, so it sticks once set.
 * - busy_timeout makes a writer wait for the lock instead of failing at once
 *   with "database is locked". It is per connection: this sets it on one, and
 *   Prisma's own `socket_timeout` (default 5 s) covers the rest of its pool.
 * A failure is logged, never fatal: the app works without them, just slower
 * under concurrent writes.
 */
export async function configureSqlite(client: PrismaClient = prisma): Promise<void> {
  if (!(process.env.DATABASE_URL ?? "").startsWith("file:")) return;
  try {
    await client.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await client.$queryRawUnsafe(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
  } catch (error) {
    console.error("[db] could not set SQLite pragmas", error);
  }
}

/** Resolves once configureSqlite has run for this process's client. */
export const sqliteReady: Promise<void> = (global.sqliteReadyGlobal ??= configureSqlite(prisma));

export default prisma;
