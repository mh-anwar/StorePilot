// The one seam between StorePilot and the Shopify Admin GraphQL API.
// Real requests go through the authenticated `admin` context from
// @shopify/shopify-app-react-router; the demo and tests use a mock that
// implements the same interface.

import type { ApiVersion } from "@shopify/shopify-app-react-router/server";

export class AdminApiError extends Error {
  constructor(
    message: string,
    public readonly details: unknown = null,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

/** Per-call options. `apiVersion` overrides the app's version for this one request ("2027-01"). */
export interface AdminCallOptions {
  apiVersion?: string;
  retryThrottled?: boolean;
}

export interface AdminClient {
  /** Runs a query or mutation and returns `data`. Throws AdminApiError on GraphQL errors. */
  graphql<T = unknown>(query: string, variables?: Record<string, unknown>, options?: AdminCallOptions): Promise<T>;
}

/** Minimal shape of the library's admin context we rely on. */
export interface GraphqlAdminLike {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown>; apiVersion?: ApiVersion },
  ) => Promise<Response>;
}

/**
 * Shopify answers a query over the cost budget with a THROTTLED GraphQL error
 * (HTTP 200) or, for REST-style limits, a 429. Both clear within a second or
 * two, so a long sync shouldn't fail on them.
 */
export function isThrottled(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  // @shopify/shopify-app-react-router rethrows every failed HTTP call (429 included) as a Response.
  if (typeof Response !== "undefined" && error instanceof Response) return error.status === 429;
  const e = error as { name?: string; body?: unknown; details?: unknown };
  if (e.name === "HttpThrottlingError") return true;
  try {
    return /"THROTTLED"/.test(JSON.stringify(e.body ?? e.details ?? null));
  } catch {
    return false;
  }
}

const THROTTLE_DELAYS_MS = [1000, 2000];

export function fromShopifyAdmin(
  admin: GraphqlAdminLike,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): AdminClient {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  async function once<T>(query: string, variables?: Record<string, unknown>, options?: AdminCallOptions) {
    const response = await admin.graphql(
      query,
      // The library's enum lags new versions; it sends any "YYYY-MM" string as is.
      options?.apiVersion ? { variables, apiVersion: options.apiVersion as ApiVersion } : { variables },
    );
    const body = (await response.json()) as { data?: T; errors?: unknown };
    if (body.errors) {
      throw new AdminApiError("Shopify Admin API returned errors", body.errors);
    }
    if (!body.data) throw new AdminApiError("Shopify Admin API returned no data");
    return body.data;
  }
  return {
    async graphql<T>(query: string, variables?: Record<string, unknown>, options?: AdminCallOptions) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once<T>(query, variables, options);
        } catch (error) {
          if (options?.retryThrottled === false || attempt >= THROTTLE_DELAYS_MS.length || !isThrottled(error)) throw error;
          await sleep(THROTTLE_DELAYS_MS[attempt]);
        }
      }
    },
  };
}
