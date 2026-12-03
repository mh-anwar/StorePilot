// Outgoing email for deadline alerts. One small transport so tests can swap it
// and so the provider can change without touching alert logic.
//
// Production uses Resend's HTTP API when RESEND_API_KEY and ALERTS_FROM_EMAIL
// are set. Without them, alerts are skipped (and logged), never faked.
//
// Emails are plain text only (no HTML body), so shop and order names can't
// inject markup.

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /**
   * Same key, same email: Resend accepts the first request and refuses repeats
   * for 24 hours. The alert and summary runs derive it from what the email is
   * about, so a run that crashed after sending but before recording it does
   * not send it again on the next run.
   */
  idempotencyKey?: string;
}

export type EmailResult =
  | { sent: true; id?: string; duplicate?: boolean }
  // permanent: retrying the same message won't help (bad address, rejected content).
  | { sent: false; reason: string; permanent?: boolean };
export type EmailTransport = (message: EmailMessage) => Promise<EmailResult>;

let override: EmailTransport | null = null;

/** Tests inject a transport; pass null to restore the real one. */
export function setEmailTransport(transport: EmailTransport | null) {
  override = transport;
}

export function emailConfigured(): boolean {
  return Boolean(override) || Boolean(process.env.RESEND_API_KEY && process.env.ALERTS_FROM_EMAIL);
}

const TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

/** Subjects are a single header line; a stray newline from a shop name would break them. */
export function oneLine(s: string): string {
  return s.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function retryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get("retry-after"));
  const base = Number.isFinite(header) && header > 0 ? header * 1000 : 500 * 2 ** attempt;
  return Math.min(base, 5_000);
}

let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Tests skip the backoff waits. */
export function setEmailSleep(fn: ((ms: number) => Promise<void>) | null) {
  sleep = fn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
}

export const resendTransport: EmailTransport = async (message) => {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.ALERTS_FROM_EMAIL;
  if (!key || !from) return { sent: false, reason: "email not configured" };
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (message.idempotencyKey) headers["Idempotency-Key"] = message.idempotencyKey.slice(0, 256);
  const body = JSON.stringify({ from, to: [message.to], subject: oneLine(message.subject), text: message.text });

  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body,
      // A hung request would otherwise stall the whole run (and its lease).
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return { sent: true, id: json.id };
    }
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    // Rate limited (Resend allows a few requests a second) or a server error: wait and retry.
    if ((res.status === 429 || res.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
      await sleep(retryDelayMs(res, attempt));
      continue;
    }
    if (res.status === 409 && message.idempotencyKey && /invalid_idempotent_request/.test(detail)) {
      // The key was already used for an email about the same thing: it went out.
      return { sent: true, duplicate: true };
    }
    // 400/422: validation (bad address and the like). 401/403 are server
    // config problems, not the message, so they stay retryable.
    const permanent = res.status === 400 || res.status === 422;
    return { sent: false, reason: `resend ${res.status}: ${detail}`, permanent };
  }
};

export async function sendEmail(message: EmailMessage): Promise<EmailResult> {
  try {
    return await (override ?? resendTransport)(message);
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
