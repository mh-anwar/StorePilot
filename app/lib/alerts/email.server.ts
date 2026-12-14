// Outgoing email for deadline alerts. One small transport so tests can swap it
// and so the provider can change without touching alert logic.
//
// Production uses Resend's HTTP API when RESEND_API_KEY and ALERTS_FROM_EMAIL
// are set. Without them, alerts are skipped (and logged), never faked.
//
// Every email is written as plain text. sendEmail adds a simple HTML version
// made from that text (textToHtml): every character escaped, links made
// clickable, nothing else. So shop and order names can't inject markup, and
// the two versions can't say different things.

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** HTML body. sendEmail fills it from `text` when left out. */
  html?: string;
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
  // reason is the provider's raw text: for logs and activity meta, never shown to merchants
  // (emailFailureText words it for them).
  | { sent: false; reason: string; permanent?: boolean; problem?: EmailProblem };
/**
 * What went wrong, for the merchant: their address was refused, our email
 * account is misconfigured (key revoked, sender not verified), or the service
 * didn't answer. Left out, it follows `permanent`.
 */
export type EmailProblem = "address" | "config" | "unavailable";

export function emailProblem(r: { permanent?: boolean; problem?: EmailProblem }): EmailProblem {
  return r.problem ?? (r.permanent ? "address" : "unavailable");
}

/** A failed send in the merchant's words, saying whether trying again helps. Starts lower case. */
export function emailFailureText(r: { permanent?: boolean; problem?: EmailProblem }): string {
  switch (emailProblem(r)) {
    case "address":
      return "the email service refused the address. Check the alert address in Settings; sending to the same address again won't help";
    case "config":
      return "StorePilot's email service isn't set up correctly right now. It's on our side, so there's nothing to change in your settings; we'll keep trying";
    default:
      return "our email service didn't respond. Try again in a few minutes";
  }
}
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

/** "1 dispute", "3 disputes". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function retryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get("retry-after"));
  const base = Number.isFinite(header) && header > 0 ? header * 1000 : 500 * 2 ** attempt;
  return Math.min(base, 5_000);
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * The HTML version of a plain-text email: paragraphs at blank lines, line
 * breaks kept, https links clickable. The text is escaped before links are
 * found, so a link can't break out of its attribute.
 */
export function textToHtml(text: string): string {
  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.replace(/^\n+|\n+$/g, ""))
    .filter(Boolean)
    .map((p) => {
      const html = escapeHtml(p)
        // Stops at an escaped quote or bracket; a trailing full stop or comma stays text.
        .replace(/https:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<>])+/g, (match) => {
          const url = match.replace(/[.,;:!?)]+$/, "");
          return `<a href="${url}">${url}</a>${match.slice(url.length)}`;
        })
        .replace(/\n/g, "<br>\n");
      return `<p style="margin:0 0 14px">${html}</p>`;
    });
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#202223;max-width:600px">\n${paragraphs.join("\n")}\n</div>`;
}

let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Tests skip the backoff waits. */
export function setEmailSleep(fn: ((ms: number) => Promise<void>) | null) {
  sleep = fn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
}

export const resendTransport: EmailTransport = async (message) => {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.ALERTS_FROM_EMAIL;
  if (!key || !from) return { sent: false, reason: "email not configured", problem: "config" };
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (message.idempotencyKey) headers["Idempotency-Key"] = message.idempotencyKey.slice(0, 256);
  const body = JSON.stringify({
    from,
    to: [message.to],
    subject: oneLine(message.subject),
    text: message.text,
    ...(message.html ? { html: message.html } : {}),
  });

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
    const problem: EmailProblem = permanent ? "address" : res.status === 401 || res.status === 403 ? "config" : "unavailable";
    return { sent: false, reason: `resend ${res.status}: ${detail}`, permanent, problem };
  }
};

export async function sendEmail(message: EmailMessage): Promise<EmailResult> {
  try {
    return await (override ?? resendTransport)({ ...message, html: message.html ?? textToHtml(message.text) });
  } catch (error) {
    // Timeouts and network errors: the service didn't answer.
    return { sent: false, reason: error instanceof Error ? error.message : String(error), problem: "unavailable" };
  }
}
