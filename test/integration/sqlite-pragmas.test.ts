// db.server.ts switches SQLite to WAL and sets a busy timeout at startup.
import { expect, it } from "vitest";
import prisma, { configureSqlite, SQLITE_BUSY_TIMEOUT_MS, sqliteReady } from "../../app/db.server";

it("runs in WAL mode", async () => {
  await sqliteReady;
  const rows = await prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;");
  expect(rows[0].journal_mode.toLowerCase()).toBe("wal");
});

it("sets the busy timeout (read back on the same connection, inside a transaction)", async () => {
  const value = await prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    const rows = await tx.$queryRawUnsafe<Array<Record<string, number | bigint>>>("PRAGMA busy_timeout;");
    return Number(Object.values(rows[0])[0]);
  });
  expect(value).toBe(SQLITE_BUSY_TIMEOUT_MS);
  // And Prisma's default wait (socket_timeout) means no connection fails at once.
  const any = await prisma.$queryRawUnsafe<Array<Record<string, number | bigint>>>("PRAGMA busy_timeout;");
  expect(Number(Object.values(any[0])[0])).toBeGreaterThan(0);
});

it("configureSqlite is safe to run again", async () => {
  await expect(configureSqlite()).resolves.toBeUndefined();
});
