import type { Job } from "@prisma/client";

export interface JobRun {
  job: Job;
  /** The parsed payload. */
  payload: unknown;
  /** This is the job's last try: handlers should fall back rather than throw. */
  lastAttempt: boolean;
  /** Extends the job's lease. False when the lease was lost and the handler must stop. */
  heartbeat(): Promise<boolean>;
}

export type JobHandler = (run: JobRun) => Promise<void>;

/** Thrown by a handler for an error that retrying can't fix: the job fails at once. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}
