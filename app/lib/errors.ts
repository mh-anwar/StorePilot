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

/** Where an unexpected error came from, so the generic message names the right thing. */
export function errorKind(error: unknown): ErrorKind {
  // The library rethrows a failed Admin API HTTP response as a Response.
  if (typeof Response !== "undefined" && error instanceof Response) return "shopify";
  if (!error || typeof error !== "object") return "other";
  const name = (error as { name?: unknown }).name;
  if (typeof name === "string" && name.startsWith("PrismaClient")) return "database";
  if (name === "AdminApiError") return "shopify";
  if (SHOPIFY_LIBRARY_ERRORS.has((error as object).constructor?.name ?? "")) return "shopify";
  return "other";
}

const GENERIC_MESSAGES: Record<ErrorKind, string> = {
  shopify: "Something went wrong talking to Shopify. Try again in a minute.",
  database: "Something went wrong saving or loading your data. Try again in a minute.",
  other: "Something went wrong. Try again in a minute.",
};

export function messageOf(error: unknown): string {
  if (error instanceof UserFacingError) return error.message;
  console.error(error);
  return GENERIC_MESSAGES[errorKind(error)];
}
