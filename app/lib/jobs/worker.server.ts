// Runs queued jobs inside the app process (no separate worker to deploy).
//
// startJobWorker() (from entry.server.tsx) polls the Job table every few
// seconds and drains whatever is due, one job at a time. enqueue callers can
// kickJobWorker() to start draining at once instead of waiting for the poll.
// Once an hour it queues the reconcile run, prunes old jobs and clears
// privacy exports older than 30 days.
//
// JOBS (env):
//   unset / "on"  the in-process worker (default)
//   "inline"      the webhook runs its job before it answers (slow, like
//                 before the queue; for debugging). The background loop still
//                 runs, but only for jobs no request ran within INLINE_GRACE_MS:
//                 retries after a failed inline run, and the hourly tasks.
//   "off"         nothing runs jobs. They stay queued until a worker is on again.
// The worker never starts under tests (NODE_ENV=test or VITEST); tests call
// runJobsOnce().

import type { Job } from "@prisma/client";
import type { StoreContext } from "../context.server";
import { DISPUTE_PREPARE, DISPUTE_PROCESS, runDisputePrepare, runDisputeProcess } from "./dispute-jobs.server";
import { claimJob, completeJob, extendJob, failJob, JOB_LEASE_MS, newWorkerId, pruneJobs } from "./queue.server";
import { purgeOldPrivacyExports } from "../gdpr.server";
import { queueHourlyReconcile, RECONCILE, runReconcile } from "./reconcile.server";
import { PermanentJobError, type JobHandler } from "./types";

export const JOB_HANDLERS: Record<string, JobHandler> = {
  [DISPUTE_PROCESS]: runDisputeProcess,
  [DISPUTE_PREPARE]: (run) => runDisputePrepare(run),
  [RECONCILE]: async (run) => {
    await runReconcile(run);
  },
};

export type JobsMode = "on" | "inline" | "off";

export function jobsMode(): JobsMode {
  const v = (process.env.JOBS ?? "").toLowerCase();
  if (v === "off") return "off";
  if (v === "inline") return "inline";
  return "on";
}

export interface RunOptions {
  handlers?: Record<string, JobHandler>;
  workerId?: string;
  now?: () => Date;
  leaseMs?: number;
  /** Stop after this many jobs. */
  limit?: number;
  /** Only run this job (inline mode). */
  id?: string;
  /** See ClaimOptions.graceMs. */
  graceMs?: number;
  /** See ClaimOptions.reserved. */
  reserved?: boolean;
}

/** JOBS=inline: how long the background loop leaves a due job to the request that queued it. */
export const INLINE_GRACE_MS = 30_000;

/** How often a running job's lease is pushed out: well inside the lease. */
function heartbeatEveryMs(leaseMs: number): number {
  return Math.max(1_000, Math.min(60_000, Math.floor(leaseMs / 3)));
}

export type JobOutcome = "done" | "retry" | "failed" | "lost";

async function runClaimed(job: Job, workerId: string, opts: RunOptions): Promise<JobOutcome> {
  const clock = opts.now ?? (() => new Date());
  const leaseMs = opts.leaseMs ?? JOB_LEASE_MS;
  const handler = (opts.handlers ?? JOB_HANDLERS)[job.kind];
  if (!handler) return failJob(job, workerId, new PermanentJobError(`No handler for job kind ${job.kind}`), { permanent: true, now: clock() });
  let lastBeat = clock().getTime();
  let payload: unknown;
  try {
    payload = JSON.parse(job.payload);
  } catch {
    return failJob(job, workerId, new PermanentJobError("Payload is not JSON"), { permanent: true, now: clock() });
  }
  // Keep the lease while the handler works: an auto-draft waiting on Claude, a
  // slow Shopify re-read or a busy database must not let another worker take
  // the job and run it twice. (handler.heartbeat is still there for loops.)
  let held = true;
  const beat = setInterval(() => {
    if (!held) return;
    extendJob(job, workerId, clock(), leaseMs)
      .then((ok) => {
        if (!held) return; // finished meanwhile
        held = ok;
        if (ok) lastBeat = clock().getTime();
        else console.warn(`[jobs] ${job.kind} ${job.id} lost its lease mid-run`);
      })
      .catch((error) => console.error(`[jobs] extending the lease on ${job.id} failed`, error));
  }, heartbeatEveryMs(leaseMs));
  beat.unref?.();
  try {
    await handler({
      job,
      payload,
      lastAttempt: job.attempts >= job.maxAttempts,
      async heartbeat() {
        const at = clock();
        if (at.getTime() - lastBeat < 30_000) return true;
        lastBeat = at.getTime();
        return extendJob(job, workerId, at, leaseMs);
      },
    });
  } catch (error) {
    held = false;
    clearInterval(beat);
    const outcome = await failJob(job, workerId, error, { permanent: error instanceof PermanentJobError, now: clock() });
    console.warn(`[jobs] ${job.kind} ${job.id} attempt ${job.attempts}/${job.maxAttempts} failed (${outcome})`, error);
    return outcome;
  }
  held = false;
  clearInterval(beat);
  return (await completeJob(job, workerId)) ? "done" : "lost";
}

/** Claims and runs due jobs until none are left (or `limit`). Returns counts per outcome. */
export async function runJobsOnce(opts: RunOptions = {}) {
  const workerId = opts.workerId ?? newWorkerId();
  const clock = opts.now ?? (() => new Date());
  const counts: Record<JobOutcome, number> & { ran: number } = { ran: 0, done: 0, retry: 0, failed: 0, lost: 0 };
  while (opts.limit === undefined || counts.ran < opts.limit) {
    const job = await claimJob({ workerId, now: clock(), leaseMs: opts.leaseMs, id: opts.id, graceMs: opts.graceMs, reserved: opts.reserved });
    if (!job) break;
    counts.ran++;
    counts[await runClaimed(job, workerId, opts)]++;
  }
  return counts;
}

/**
 * Runs a request's just-queued prepare jobs. The demo always runs them here,
 * in the request (its Admin API lives in memory, and the visitor should see
 * the drafts at once), as does JOBS=inline. Otherwise the background worker
 * is kicked and the inbox shows "Preparing…" until each one is done.
 * Returns true when the jobs ran here.
 */
export function preparesInRequest(ctx: StoreContext): boolean {
  return ctx.isDemo || jobsMode() === "inline";
}

export async function runPrepareJobs(ctx: StoreContext, jobIds: string[]): Promise<boolean> {
  if (!jobIds.length) return false;
  if (!preparesInRequest(ctx)) {
    kickJobWorker();
    return false;
  }
  const handlers = { ...JOB_HANDLERS, [DISPUTE_PREPARE]: (run: Parameters<JobHandler>[0]) => runDisputePrepare(run, { ctx }) };
  for (const id of jobIds) await runJobsOnce({ id, handlers, reserved: true });
  return true;
}

// ---- in-process loop ----

const POLL_MS = 2000;
const HOUR = 60 * 60 * 1000;

interface WorkerState {
  id: string;
  draining: boolean;
  again: boolean;
  poll?: ReturnType<typeof setInterval>;
  hourly?: ReturnType<typeof setInterval>;
}

declare global {
  // eslint-disable-next-line no-var
  var __storepilotJobWorker: WorkerState | undefined;
}

async function drain(state: WorkerState) {
  if (state.draining) {
    state.again = true;
    return;
  }
  state.draining = true;
  try {
    do {
      state.again = false;
      await runJobsOnce({ workerId: state.id, graceMs: jobsMode() === "inline" ? INLINE_GRACE_MS : 0 });
    } while (state.again);
  } catch (error) {
    console.error("[jobs] worker pass failed", error);
  } finally {
    state.draining = false;
  }
}

async function hourly(state: WorkerState) {
  try {
    await queueHourlyReconcile();
    const pruned = await pruneJobs();
    if (pruned.done || pruned.failed) console.log("[jobs] pruned", JSON.stringify(pruned));
    // customers/data_request exports are kept 30 days, then cleared (gdpr.server.ts).
    const exportsPurged = await purgeOldPrivacyExports(new Date());
    if (exportsPurged) console.log("[gdpr] cleared old data request exports", exportsPurged);
  } catch (error) {
    console.error("[jobs] hourly tasks failed", error);
  }
  void drain(state);
}

export function startJobWorker() {
  if (globalThis.__storepilotJobWorker) return;
  // Inline mode runs the loop too, for the retries and hourly tasks no request runs.
  if (process.env.NODE_ENV === "test" || process.env.VITEST || jobsMode() === "off") return;
  const state: WorkerState = { id: newWorkerId(), draining: false, again: false };
  globalThis.__storepilotJobWorker = state;
  state.poll = setInterval(() => void drain(state), POLL_MS);
  state.poll.unref?.();
  state.hourly = setInterval(() => void hourly(state), HOUR);
  state.hourly.unref?.();
  setTimeout(() => void hourly(state), 2 * 60_000).unref?.();
  void drain(state);
}

/** Starts a pass now instead of at the next poll. No-op without a running worker. */
export function kickJobWorker() {
  const state = globalThis.__storepilotJobWorker;
  if (state) void drain(state);
}
