// The hourly email run: deadline alerts, welcome emails for new installs,
// outcome emails for disputes the bank just decided, then the monthly summary
// when due.
//
// Two things can start it: the in-process hourly timer, and /cron/deadlines
// for hosts that prefer an outside scheduler. Both go through runEmailJobs,
// which takes the "email-run" lease first (job-lock.server.ts). If a run is
// already going anywhere (this process, or another instance on the same
// database during a deploy), the new one is skipped, never run alongside.

import { DEFAULT_LEASE_MS, withJobLock } from "../job-lock.server";
import { runDeadlineAlerts, type AlertRunResult } from "./deadlines.server";
import { runOutcomeEmails, type OutcomeRunResult } from "./outcome.server";
import { runMonthlySummaries, type SummaryRunResult } from "./summary.server";
import { runWelcomeEmails, type WelcomeRunResult } from "./welcome.server";

export const EMAIL_RUN_LOCK = "email-run";

export type EmailRunResult =
  | { skipped: "locked" }
  | (AlertRunResult & { welcome: WelcomeRunResult; outcome: OutcomeRunResult; summaries: SummaryRunResult });

export async function runEmailJobs(
  now = new Date(),
  opts: { ttlMs?: number } = {},
): Promise<EmailRunResult> {
  const r = await withJobLock(
    EMAIL_RUN_LOCK,
    async (lease) => {
      const alerts = await runDeadlineAlerts(now, { lease });
      // Lost the lease mid-run: whoever has it now does the rest.
      const welcome: WelcomeRunResult =
        alerts.skipped === "lease lost"
          ? { skipped: "lease lost", emails: 0, failures: 0 }
          : await runWelcomeEmails(now, { lease });
      const outcome: OutcomeRunResult =
        welcome.skipped === "lease lost"
          ? { skipped: "lease lost", emails: 0, failures: 0 }
          : await runOutcomeEmails(now, { lease });
      const summaries: SummaryRunResult =
        outcome.skipped === "lease lost"
          ? { skipped: "lease lost", emails: 0, quiet: 0, failures: 0 }
          : await runMonthlySummaries(now, { lease });
      return { ...alerts, welcome, outcome, summaries };
    },
    { ttlMs: opts.ttlMs ?? DEFAULT_LEASE_MS },
  );
  return r.ran ? r.value : { skipped: "locked" };
}

// In-process scheduler. One hourly timer per process; the lease keeps several
// processes (or a cron call landing mid-run) from sending twice.
const HOUR = 60 * 60 * 1000;
declare global {
  // eslint-disable-next-line no-var
  var __storepilotAlertTimer: ReturnType<typeof setInterval> | undefined;
}

export function startAlertScheduler() {
  if (globalThis.__storepilotAlertTimer) return;
  if (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.DEADLINE_ALERTS === "off") return;
  const tick = async () => {
    try {
      const r = await runEmailJobs();
      if ("summaries" in r) {
        if (r.emails || r.failures || r.skipped === "lease lost") {
          console.log("[alerts]", JSON.stringify({ ...r, welcome: undefined, outcome: undefined, summaries: undefined }));
        }
        if (r.welcome.emails || r.welcome.failures) console.log("[welcome]", JSON.stringify(r.welcome));
        if (r.outcome.emails || r.outcome.failures) console.log("[outcome]", JSON.stringify(r.outcome));
        const m = r.summaries;
        if (m.emails || m.failures) console.log("[summary]", JSON.stringify(m));
      } else {
        console.log("[alerts] skipped: another run holds the lock");
      }
    } catch (error) {
      console.error("[alerts] run failed", error);
    }
  };
  globalThis.__storepilotAlertTimer = setInterval(tick, HOUR);
  globalThis.__storepilotAlertTimer.unref?.();
  setTimeout(tick, 60_000).unref?.();
}
