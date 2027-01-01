export type ActionResult =
  | { ok: true; message: string }
  // code "plan_limit": the monthly pack allowance is used up; the UI offers an upgrade.
  // "check_submission" offers a read-only status check before another attempt.
  | { ok: false; error: string; code?: "plan_limit" | "check_submission" };
