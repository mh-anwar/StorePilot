// The durable job queue: dedupe, retry with backoff, leases, pruning, stats.
import { beforeEach, describe, expect, it } from "vitest";
import {
  backoffMs,
  claimJob,
  completeJob,
  enqueueJob,
  failJob,
  pruneJobs,
  queueStats,
} from "../../app/lib/jobs/queue.server";
import { PermanentJobError, type JobHandler } from "../../app/lib/jobs/types";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";

beforeEach(resetDb);

const T0 = new Date("2026-12-10T12:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

describe("enqueue", () => {
  it("queues one job per dedupe key", async () => {
    const a = await enqueueJob({ kind: "test", dedupeKey: "k1", payload: { n: 1 }, runAfter: T0 });
    const b = await enqueueJob({ kind: "test", dedupeKey: "k1", payload: { n: 2 }, runAfter: T0 });
    expect(a.deduped).toBe(false);
    expect(b.deduped).toBe(true);
    expect(b.job.id).toBe(a.job.id);
    expect(await prisma.job.count()).toBe(1);
    // Different key, or no key: separate jobs.
    await enqueueJob({ kind: "test", dedupeKey: "k2", runAfter: T0 });
    await enqueueJob({ kind: "test", runAfter: T0 });
    await enqueueJob({ kind: "test", runAfter: T0 });
    expect(await prisma.job.count()).toBe(4);
  });

  it("dedupes concurrent enqueues of the same key", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => enqueueJob({ kind: "test", dedupeKey: "same", runAfter: T0 })),
    );
    expect(new Set(results.map((r) => r.job.id)).size).toBe(1);
    expect(results.filter((r) => !r.deduped)).toHaveLength(1);
  });
});

describe("retry and backoff", () => {
  it("backs off 30 s, 1 min, 2 min… and gives up after maxAttempts", async () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(backoffMs(20)).toBe(60 * 60 * 1000);

    let calls = 0;
    const handlers: Record<string, JobHandler> = {
      flaky: async () => {
        calls++;
        throw new Error(`boom ${calls}`);
      },
    };
    const { job } = await enqueueJob({ kind: "flaky", runAfter: T0, maxAttempts: 3 });

    expect(await runJobsOnce({ handlers, now: () => T0 })).toMatchObject({ ran: 1, retry: 1 });
    let row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row).toMatchObject({ status: "queued", attempts: 1, lastError: "Error: boom 1", lockedBy: null });
    expect(row.runAfter.getTime()).toBe(T0.getTime() + 30_000);

    // Not due yet.
    expect(await runJobsOnce({ handlers, now: () => at(29_000) })).toMatchObject({ ran: 0 });
    expect(await runJobsOnce({ handlers, now: () => at(30_000) })).toMatchObject({ ran: 1, retry: 1 });
    row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row.runAfter.getTime()).toBe(at(30_000).getTime() + 60_000);

    expect(await runJobsOnce({ handlers, now: () => at(90_000) })).toMatchObject({ ran: 1, failed: 1 });
    row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row).toMatchObject({ status: "failed", attempts: 3, lastError: "Error: boom 3" });
    expect(calls).toBe(3);
    // Never picked up again.
    expect(await runJobsOnce({ handlers, now: () => at(10 * 3600_000) })).toMatchObject({ ran: 0 });
  });

  it("tells the handler when it is on its last attempt", async () => {
    const seen: boolean[] = [];
    const handlers: Record<string, JobHandler> = {
      t: async ({ lastAttempt }) => {
        seen.push(lastAttempt);
        if (!lastAttempt) throw new Error("not yet");
      },
    };
    await enqueueJob({ kind: "t", runAfter: T0, maxAttempts: 2 });
    await runJobsOnce({ handlers, now: () => T0 });
    await runJobsOnce({ handlers, now: () => at(3600_000) });
    expect(seen).toEqual([false, true]);
    expect(await prisma.job.findFirstOrThrow()).toMatchObject({ status: "done", lastError: null });
  });

  it("fails at once on a permanent error, an unknown kind or a bad payload", async () => {
    const handlers: Record<string, JobHandler> = {
      perm: async () => {
        throw new PermanentJobError("no shop");
      },
    };
    await enqueueJob({ kind: "perm", runAfter: T0 });
    await enqueueJob({ kind: "nobody-handles-this", runAfter: T0 });
    const bad = await prisma.job.create({ data: { kind: "perm", payload: "{not json", runAfter: T0 } });
    expect(await runJobsOnce({ handlers, now: () => T0 })).toMatchObject({ ran: 3, failed: 3 });
    const rows = await prisma.job.findMany();
    expect(rows.every((r) => r.status === "failed" && r.attempts === 1)).toBe(true);
    expect(rows.find((r) => r.id === bad.id)!.lastError).toMatch(/not JSON/);
  });
});

describe("leases", () => {
  it("a running job can't be claimed twice; a crashed one is re-claimed after its lease runs out", async () => {
    const { job } = await enqueueJob({ kind: "t", runAfter: T0 });
    const a = await claimJob({ workerId: "A", now: T0, leaseMs: 60_000 });
    expect(a?.id).toBe(job.id);
    expect(a).toMatchObject({ status: "running", attempts: 1, lockedBy: "A" });

    // Worker A "crashes" mid-run. While its lease holds, nobody else gets the job.
    expect(await claimJob({ workerId: "B", now: at(10_000), leaseMs: 60_000 })).toBeNull();
    expect(await claimJob({ workerId: "B", now: at(59_999), leaseMs: 60_000 })).toBeNull();

    // After it expires, B takes over.
    const b = await claimJob({ workerId: "B", now: at(60_000), leaseMs: 60_000 });
    expect(b).toMatchObject({ id: job.id, lockedBy: "B", attempts: 2 });

    // A wakes up late: it can neither finish nor fail the job B now holds.
    expect(await completeJob(a!, "A")).toBe(false);
    expect(await failJob(a!, "A", new Error("late"), { now: at(61_000) })).toBe("lost");
    expect(await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "running", lockedBy: "B" });

    expect(await completeJob(b!, "B")).toBe(true);
    expect(await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "done", lockedBy: null });
  });

  it("racing workers run each job exactly once", async () => {
    for (let i = 0; i < 6; i++) await enqueueJob({ kind: "count", runAfter: T0, payload: { i } });
    const runs: number[] = [];
    let inFlight = 0;
    let maxInFlightPerJob = 0;
    const active = new Map<number, number>();
    const handlers: Record<string, JobHandler> = {
      count: async ({ payload }) => {
        const i = (payload as { i: number }).i;
        active.set(i, (active.get(i) ?? 0) + 1);
        maxInFlightPerJob = Math.max(maxInFlightPerJob, active.get(i)!);
        inFlight++;
        await new Promise((r) => setTimeout(r, 5));
        runs.push(i);
        inFlight--;
        active.set(i, active.get(i)! - 1);
      },
    };
    const results = await Promise.all(
      ["w1", "w2", "w3"].map((workerId) => runJobsOnce({ handlers, workerId, now: () => T0 })),
    );
    expect(results.reduce((n, r) => n + r.done, 0)).toBe(6);
    expect(runs.sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(maxInFlightPerJob).toBe(1);
    expect(inFlight).toBe(0);
  });

  it("gives up on a job whose runs keep dying", async () => {
    const { job } = await enqueueJob({ kind: "t", runAfter: T0, maxAttempts: 2 });
    await claimJob({ workerId: "A", now: T0, leaseMs: 1000 });
    await claimJob({ workerId: "B", now: at(2000), leaseMs: 1000 });
    // Third claim: attempts would be 3 > 2, so it is marked failed instead of run.
    expect(await claimJob({ workerId: "C", now: at(4000), leaseMs: 1000 })).toBeNull();
    expect(await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "failed", lockedBy: null });
  });

  it("heartbeat keeps a long job's lease", async () => {
    let now = T0;
    const handlers: Record<string, JobHandler> = {
      long: async ({ heartbeat }) => {
        now = at(45_000);
        expect(await heartbeat()).toBe(true);
        // Another worker looking at 70 s sees an unexpired lease (extended at 45 s to 105 s).
        expect(await claimJob({ workerId: "other", now: at(70_000), leaseMs: 60_000 })).toBeNull();
      },
    };
    await enqueueJob({ kind: "long", runAfter: T0 });
    expect(await runJobsOnce({ handlers, now: () => now, leaseMs: 60_000 })).toMatchObject({ done: 1 });
  });
});

describe("leases without a handler heartbeat", () => {
  it("the worker keeps the lease while a handler waits (a slow auto-draft)", async () => {
    const leaseMs = 1_500;
    let stolen: unknown = "not checked";
    const handlers: Record<string, JobHandler> = {
      // Never calls heartbeat(): one long await, like waiting on Claude.
      slow: async () => {
        await new Promise((r) => setTimeout(r, 2_600));
        // Past the original lease: another worker still can't take it.
        stolen = await claimJob({ workerId: "other", leaseMs });
      },
    };
    await enqueueJob({ kind: "slow" });
    expect(await runJobsOnce({ handlers, leaseMs })).toMatchObject({ done: 1 });
    expect(stolen).toBeNull();
  });
});

describe("JOBS=inline", () => {
  it("the background loop leaves fresh jobs to the request, then picks up what it left (a retry)", async () => {
    const { job } = await enqueueJob({ kind: "t", runAfter: T0 });
    const ran: string[] = [];
    const handlers: Record<string, JobHandler> = { t: async ({ job: j }) => void ran.push(j.id) };
    expect(await runJobsOnce({ handlers, now: () => at(5_000), graceMs: 30_000 })).toMatchObject({ ran: 0 });
    expect(await runJobsOnce({ handlers, now: () => at(31_000), graceMs: 30_000 })).toMatchObject({ done: 1 });
    expect(ran).toEqual([job.id]);
  });
});

describe("housekeeping", () => {
  it("prunes old finished jobs and reports queue depth without details", async () => {
    const old = new Date(T0.getTime() - 8 * 24 * 3600_000);
    await prisma.job.create({ data: { kind: "t", status: "done", runAfter: old, dedupeKey: "old-done" } });
    await prisma.$executeRaw`UPDATE "Job" SET "updatedAt" = ${old} WHERE "dedupeKey" = 'old-done'`;
    await prisma.job.create({ data: { kind: "t", status: "done", runAfter: T0 } });
    await prisma.job.create({ data: { kind: "t", status: "failed", runAfter: T0 } });
    await prisma.job.create({ data: { kind: "t", status: "queued", runAfter: at(-90_000), shopId: "shop-1" } });
    await prisma.job.create({ data: { kind: "t", status: "queued", runAfter: at(60_000) } });

    expect(await pruneJobs(T0)).toEqual({ done: 1, failed: 0 });
    expect(await prisma.job.count()).toBe(4);

    const stats = await queueStats(T0);
    expect(stats).toEqual({ queued: 2, running: 0, failed: 1, oldestQueuedAgeSeconds: 90 });
    expect(JSON.stringify(stats)).not.toMatch(/shop-1/);
  });
});
