// A small durable job queue on the Job table (SQLite, no extra services).
//
// - enqueueJob: inserts a job. A dedupeKey makes it idempotent: a second
//   enqueue with the same key returns the first job instead of adding one.
// - claimJob: takes the next due job with a lease (lockedUntil). Claiming is a
//   conditional UPDATE, and SQLite serializes writes, so of two workers racing
//   for the same row exactly one wins. A job whose holder crashed keeps status
//   "running" until its lease runs out; then it is due again.
// - completeJob / failJob: only the current lease holder (lockedBy) can finish
//   a job, so a worker that lost its lease can't overwrite the new holder.
//   Failures retry with exponential backoff until maxAttempts, then "failed".
// - pruneJobs: deletes old finished jobs so the table stays small.

import type { Job } from "@prisma/client";
import { randomUUID } from "node:crypto";
import prisma from "../../db.server";

export type JobStatus = "queued" | "running" | "done" | "failed";

export const DEFAULT_MAX_ATTEMPTS = 5;
/** Longer than any normal run (an auto-draft can take ~90 s). The worker extends it while a handler runs. */
export const JOB_LEASE_MS = 5 * 60 * 1000;
const BACKOFF_BASE_MS = 30 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;
const ERROR_MAX_CHARS = 1000;

/** Delay before retry number `attempts` (1-based): 30 s, 1 min, 2 min, 4 min… capped at an hour. */
export function backoffMs(attempts: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MS);
}

export function newWorkerId(): string {
  return `${process.pid}:${randomUUID()}`;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

export interface EnqueueInput {
  kind: string;
  shopId?: string | null;
  payload?: unknown;
  dedupeKey?: string | null;
  runAfter?: Date;
  maxAttempts?: number;
}

export async function enqueueJob(input: EnqueueInput): Promise<{ job: Job; deduped: boolean }> {
  const data = {
    kind: input.kind,
    shopId: input.shopId ?? null,
    payload: JSON.stringify(input.payload ?? {}),
    dedupeKey: input.dedupeKey ?? null,
    runAfter: input.runAfter ?? new Date(),
    maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
  };
  try {
    return { job: await prisma.job.create({ data }), deduped: false };
  } catch (error) {
    if (!input.dedupeKey || !isUniqueViolation(error)) throw error;
    const existing = await prisma.job.findUnique({ where: { dedupeKey: input.dedupeKey } });
    // Pruned between the insert and the read: nothing left to dedupe against.
    if (!existing) return { job: await prisma.job.create({ data }), deduped: false };
    return { job: existing, deduped: true };
  }
}

/**
 * A queued job that is due, or a running job whose lease ran out. `graceMs`:
 * only queued jobs due at least that long ago (see ClaimOptions.graceMs).
 */
function dueWhere(now: Date, graceMs = 0, reserved = false) {
  return {
    OR: [
      reserved ? { status: "queued" } : { status: "queued", runAfter: { lte: new Date(now.getTime() - graceMs) } },
      { status: "running", lockedUntil: { lte: now } },
    ],
  };
}

export interface ClaimOptions {
  workerId: string;
  now?: Date;
  leaseMs?: number;
  /** Only claim this job (inline runs). */
  id?: string;
  /**
   * Leave queued jobs alone until they've been due this long. With JOBS=inline
   * the request runs its own job at once; the background loop only picks up
   * what no request did (retries, the hourly reconcile).
   */
  graceMs?: number;
  /**
   * With `id`: claim it even if its runAfter is still ahead. Jobs a request
   * runs itself are queued a few minutes ahead so the background loop leaves
   * them alone (see queuePrepareAll's `inRequest`).
   */
  reserved?: boolean;
}

/**
 * Takes the oldest due job, or null when there is none. Increments attempts
 * on every claim, so a job that keeps crashing its worker still runs out of
 * attempts. A reclaimed job already past maxAttempts is marked failed here.
 */
export async function claimJob(opts: ClaimOptions): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const leaseMs = opts.leaseMs ?? JOB_LEASE_MS;
  for (let tries = 0; tries < 10; tries++) {
    const where = { ...dueWhere(now, opts.graceMs, Boolean(opts.id && opts.reserved)), ...(opts.id ? { id: opts.id } : {}) };
    const candidate = await prisma.job.findFirst({
      where,
      orderBy: [{ runAfter: "asc" }, { createdAt: "asc" }],
      select: { id: true },
    });
    if (!candidate) return null;
    const won = await prisma.job.updateMany({
      where: { ...dueWhere(now, opts.graceMs, Boolean(opts.id && opts.reserved)), id: candidate.id },
      data: {
        status: "running",
        lockedBy: opts.workerId,
        lockedUntil: new Date(now.getTime() + leaseMs),
        attempts: { increment: 1 },
      },
    });
    if (won.count !== 1) continue; // another worker took it first; look again
    const job = await prisma.job.findUniqueOrThrow({ where: { id: candidate.id } });
    if (job.attempts > job.maxAttempts) {
      // Its earlier runs never finished (the process died mid-run each time).
      await prisma.job.updateMany({
        where: { id: job.id, lockedBy: opts.workerId },
        data: {
          status: "failed",
          lockedBy: null,
          lockedUntil: null,
          lastError: job.lastError ?? "Gave up: the job's runs never finished (lease expired).",
        },
      });
      continue;
    }
    return job;
  }
  return null;
}

/** Pushes the lease out. False when this worker no longer holds the job. */
export async function extendJob(job: Job, workerId: string, now = new Date(), leaseMs = JOB_LEASE_MS): Promise<boolean> {
  const r = await prisma.job.updateMany({
    where: { id: job.id, lockedBy: workerId, status: "running" },
    data: { lockedUntil: new Date(now.getTime() + leaseMs) },
  });
  return r.count === 1;
}

export async function completeJob(job: Job, workerId: string): Promise<boolean> {
  const r = await prisma.job.updateMany({
    where: { id: job.id, lockedBy: workerId, status: "running" },
    data: { status: "done", lockedBy: null, lockedUntil: null, lastError: null },
  });
  return r.count === 1;
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.slice(0, ERROR_MAX_CHARS);
}

/**
 * Records a failed run. Retries later with backoff, or marks the job failed
 * when it has used its attempts (or `permanent` is set). Returns what happened,
 * or "lost" when another worker holds the job now.
 */
export async function failJob(
  job: Job,
  workerId: string,
  error: unknown,
  opts: { now?: Date; permanent?: boolean } = {},
): Promise<"retry" | "failed" | "lost"> {
  const now = opts.now ?? new Date();
  const giveUp = opts.permanent || job.attempts >= job.maxAttempts;
  const r = await prisma.job.updateMany({
    where: { id: job.id, lockedBy: workerId, status: "running" },
    data: giveUp
      ? { status: "failed", lockedBy: null, lockedUntil: null, lastError: errorText(error) }
      : {
          status: "queued",
          lockedBy: null,
          lockedUntil: null,
          lastError: errorText(error),
          runAfter: new Date(now.getTime() + backoffMs(job.attempts)),
        },
  });
  if (r.count !== 1) return "lost";
  return giveUp ? "failed" : "retry";
}

const DAY = 24 * 60 * 60 * 1000;

/** Deletes done jobs after a week and failed ones after a month. */
export async function pruneJobs(now = new Date(), opts: { doneAfterMs?: number; failedAfterMs?: number } = {}) {
  const done = await prisma.job.deleteMany({
    where: { status: "done", updatedAt: { lt: new Date(now.getTime() - (opts.doneAfterMs ?? 7 * DAY)) } },
  });
  const failed = await prisma.job.deleteMany({
    where: { status: "failed", updatedAt: { lt: new Date(now.getTime() - (opts.failedAfterMs ?? 30 * DAY)) } },
  });
  return { done: done.count, failed: failed.count };
}

export interface QueueStats {
  queued: number;
  running: number;
  failed: number;
  /** Seconds since the oldest due queued job should have started; 0 when none. */
  oldestQueuedAgeSeconds: number;
}

/** Counts only, for /healthz. No shop ids or payloads. */
export async function queueStats(now = new Date()): Promise<QueueStats> {
  const [groups, oldest] = await Promise.all([
    prisma.job.groupBy({ by: ["status"], _count: { _all: true }, where: { status: { in: ["queued", "running", "failed"] } } }),
    prisma.job.findFirst({
      where: { status: "queued", runAfter: { lte: now } },
      orderBy: { runAfter: "asc" },
      select: { runAfter: true },
    }),
  ]);
  const count = (s: JobStatus) => groups.find((g) => g.status === s)?._count._all ?? 0;
  return {
    queued: count("queued"),
    running: count("running"),
    failed: count("failed"),
    oldestQueuedAgeSeconds: oldest ? Math.max(0, Math.round((now.getTime() - oldest.runAfter.getTime()) / 1000)) : 0,
  };
}
