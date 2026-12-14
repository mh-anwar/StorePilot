// Errors whose message is written for the merchant. Route actions catch these
// and show the message in a banner; anything else is logged and shown generically.

export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

export class PlanLimitError extends UserFacingError {
  constructor(
    public readonly used: number,
    public readonly limit: number,
  ) {
    super(
      `You've used all ${limit} evidence packs included in your plan this month. Upgrade to keep building packs.`,
    );
    this.name = "PlanLimitError";
  }
}

// Error classes @shopify/shopify-api throws for failed Admin API calls. They don't
// set `name`, so match the class name.
const SHOPIFY_LIBRARY_ERRORS = new Set([
  "GraphqlQueryError",
  "HttpRequestError",
  "HttpMaxRetriesError",
  "HttpResponseError",
  "HttpRetriableError",
  "HttpInternalError",
  "HttpThrottlingError",
]);

export type ErrorKind = "shopify" | "database" | "other";

const isResponse = (error: unknown): error is Response =>
  typeof Response !== "undefined" && error instanceof Response;

/** Where an unexpected error came from, so the generic message names the right thing. */
export function errorKind(error: unknown): ErrorKind {
  // The library rethrows a failed Admin API HTTP response as a Response.
  if (isResponse(error)) return "shopify";
  if (!error || typeof error !== "object") return "other";
  const name = (error as { name?: unknown }).name;
  if (typeof name === "string" && name.startsWith("PrismaClient")) return "database";
  if (name === "AdminApiError") return "shopify";
  if (SHOPIFY_LIBRARY_ERRORS.has((error as object).constructor?.name ?? "")) return "shopify";
  return "other";
}

/** Every message says whether trying again helps. */
const GENERIC_MESSAGES: Record<ErrorKind, string> = {
  shopify: "Something went wrong talking to Shopify. Try again in a minute.",
  database: "Something went wrong saving or loading your data. Try again in a minute.",
  other: "Something went wrong. Try again in a minute.",
};
const SHOPIFY_SIGN_IN =
  "Shopify asked StorePilot to sign in again. Reload the page and try once more; if it keeps happening, open StorePilot again from your Shopify admin.";
const SHOPIFY_PERMISSION =
  "Shopify didn't give StorePilot permission to do that. Open StorePilot from your Shopify admin and approve any permissions it asks for; trying again won't help until then.";
const SHOPIFY_BUSY = "Shopify is busy right now. Try again in a minute.";
const SHOPIFY_REFUSED =
  "Shopify turned that request down. Trying again won't help; reload the page, and contact StorePilot support if it keeps happening.";

/** GraphQL error codes Shopify sends in `errors[].extensions.code`, from AdminApiError.details. */
function graphqlCodes(error: unknown): string[] {
  const details = (error as { details?: unknown })?.details;
  if (!Array.isArray(details)) return [];
  return details
    .map((e) => (e as { extensions?: { code?: unknown } })?.extensions?.code)
    .filter((c): c is string => typeof c === "string");
}

/** The merchant's message for an error that isn't a UserFacingError. */
function genericMessage(error: unknown): string {
  if (isResponse(error)) {
    if (error.status === 401) return SHOPIFY_SIGN_IN;
    if (error.status === 403) return SHOPIFY_PERMISSION;
    if (error.status === 429 || error.status >= 500) return SHOPIFY_BUSY;
    if (error.status >= 400) return SHOPIFY_REFUSED;
  }
  const codes = graphqlCodes(error);
  if (codes.includes("ACCESS_DENIED")) return SHOPIFY_PERMISSION;
  if (codes.includes("THROTTLED")) return SHOPIFY_BUSY;
  return GENERIC_MESSAGES[errorKind(error)];
}

/** Where the error happened, for the log line. Never shown to the merchant. */
export interface ErrorContext {
  intent?: string | null;
  shop?: string | null;
  disputeId?: string | null;
}

function contextText(ctx: ErrorContext | undefined): string {
  if (!ctx) return "";
  return Object.entries(ctx)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
}

/**
 * Logs what really went wrong. A thrown Response logs as `Response {}` on its
 * own, so its status and (the start of its) body are read out instead; the
 * body is read from a clone, after the fact, without holding up the answer.
 */
export function logError(error: unknown, ctx?: ErrorContext): void {
  const where = contextText(ctx);
  const prefix = where ? `[action] ${where}` : "[action]";
  if (isResponse(error)) {
    const head = `${prefix} Shopify answered HTTP ${error.status}${error.statusText ? ` ${error.statusText}` : ""}`;
    let body: Promise<string>;
    try {
      body = error.bodyUsed ? Promise.resolve("") : error.clone().text();
    } catch {
      body = Promise.resolve("");
    }
    void body
      .catch(() => "")
      .then((text) => console.error(text ? `${head}: ${text.slice(0, 500)}` : head));
    return;
  }
  const details = (error as { details?: unknown })?.details;
  if (details) {
    let json = "";
    try {
      json = JSON.stringify(details).slice(0, 1000);
    } catch {
      // Unserializable details: the error itself is still logged.
    }
    console.error(prefix, error, json);
    return;
  }
  console.error(prefix, error);
}

export function messageOf(error: unknown, ctx?: ErrorContext): string {
  if (error instanceof UserFacingError) return error.message;
  logError(error, ctx);
  return genericMessage(error);
}
