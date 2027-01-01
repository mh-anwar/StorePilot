// Typed wrappers around the GraphQL documents in ./queries. Everything that
// talks to Shopify goes through an AdminClient, so the demo and the tests can
// swap in MockShopifyAdmin without touching this file.

import type { AdminClient } from "./admin-client";
import { UserFacingError } from "../errors";
import {
  DISPUTE_EVIDENCE_UPDATE,
  DISPUTE_QUERY,
  DISPUTES_QUERY,
  FULFILLMENT_EVENTS_QUERY,
  ORDER_EVIDENCE_QUERY,
  ORDER_HISTORY_QUERY,
  ORDER_JOURNEY_QUERY,
  ORDER_RETURNS_QUERY,
  ORDER_RISK_QUERY,
  ORDER_TIMELINE_QUERY,
  SHOP_QUERY,
} from "./queries";
import {
  normalizeDispute,
  type RawDispute,
  type RawOrder,
  type RawOrderExtras,
  type RawShop,
} from "./normalize";
import type { RemoteDispute } from "../disputes/types";

const PAGE_SIZE = 50;
/** Hard stop so a misbehaving cursor can never loop forever. */
const MAX_PAGES = 40;

export async function fetchAllDisputes(
  admin: AdminClient,
  opts: { query?: string } = {},
): Promise<RemoteDispute[]> {
  const out: RemoteDispute[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data: {
      disputes: {
        edges: Array<{ node: RawDispute }>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    } = await admin.graphql(DISPUTES_QUERY, {
      first: PAGE_SIZE,
      after,
      query: opts.query ?? null,
    });
    for (const edge of data.disputes.edges) out.push(normalizeDispute(edge.node));
    if (!data.disputes.pageInfo.hasNextPage || !data.disputes.pageInfo.endCursor) break;
    after = data.disputes.pageInfo.endCursor;
  }
  return out;
}

export async function fetchDispute(admin: AdminClient, id: string): Promise<RemoteDispute | null> {
  const data = await admin.graphql<{ dispute: RawDispute | null }>(DISPUTE_QUERY, { id });
  return data.dispute ? normalizeDispute(data.dispute) : null;
}

export async function fetchOrder(admin: AdminClient, id: string): Promise<RawOrder | null> {
  const data = await admin.graphql<{ order: RawOrder | null }>(ORDER_EVIDENCE_QUERY, { id });
  return data.order;
}

const EXTRA_QUERIES: Record<keyof RawOrderExtras, string> = {
  history: ORDER_HISTORY_QUERY,
  risk: ORDER_RISK_QUERY,
  journey: ORDER_JOURNEY_QUERY,
  timeline: ORDER_TIMELINE_QUERY,
  fulfillmentEvents: FULFILLMENT_EVENTS_QUERY,
  returns: ORDER_RETURNS_QUERY,
};

/**
 * Reads the optional parts of the pack in parallel. A part whose query fails
 * (missing scope, renamed field, throttling) is left undefined and logged;
 * it never fails the pack. A part whose order comes back null is null.
 */
export async function fetchOrderExtras(admin: AdminClient, id: string): Promise<RawOrderExtras> {
  const keys = Object.keys(EXTRA_QUERIES) as Array<keyof RawOrderExtras>;
  const results = await Promise.allSettled(
    keys.map((key) => admin.graphql<{ order: Record<string, unknown> | null }>(EXTRA_QUERIES[key], { id })),
  );
  const extras: RawOrderExtras = {};
  results.forEach((result, i) => {
    const key = keys[i];
    if (result.status === "rejected") {
      console.warn(`[pack] optional evidence "${key}" unavailable:`, (result.reason as Error)?.message ?? result.reason);
      return;
    }
    (extras as Record<string, unknown>)[key] = result.value?.order ?? null;
  });
  return extras;
}

export async function fetchShop(admin: AdminClient): Promise<RawShop> {
  const data = await admin.graphql<{ shop: RawShop }>(SHOP_QUERY);
  return data.shop;
}

export interface EvidenceUpdateResult {
  submitted: boolean;
  errors: string[];
}

export async function updateDisputeEvidence(
  admin: AdminClient,
  evidenceId: string,
  input: Record<string, unknown>,
): Promise<EvidenceUpdateResult> {
  const data = await admin.graphql<{
    disputeEvidenceUpdate: {
      disputeEvidence: { id: string; submitted: boolean } | null;
      userErrors: Array<{ field: string[] | null; message: string }>;
    } | null;
  }>(DISPUTE_EVIDENCE_UPDATE, { id: evidenceId, input }, { retryThrottled: input.submitEvidence !== true });
  const result = data?.disputeEvidenceUpdate;
  const evidence = result?.disputeEvidence;
  // Shopify can omit the evidence on a rejection. Keep the field errors, but
  // never treat an empty reply or a different evidence form as a successful save.
  // A malformed or unrelated form cannot establish rejection, even alongside
  // field errors. Let the caller reconcile without releasing the submit lock.
  if (evidence != null && (evidence.id !== evidenceId || typeof evidence.submitted !== "boolean")) {
    throw new UserFacingError(
      "Shopify didn't confirm the evidence update. Check the dispute in your Shopify admin before trying again.",
    );
  }
  if (Array.isArray(result?.userErrors) && result.userErrors.length) {
    return {
      submitted: evidence?.submitted === true,
      errors: result.userErrors.map((e) =>
        e.field?.length ? `${e.field.join(".")}: ${e.message}` : e.message,
      ),
    };
  }
  if (
    !Array.isArray(result?.userErrors) ||
    !evidence ||
    (evidence.submitted && input.submitEvidence !== true)
  ) {
    throw new UserFacingError(
      "Shopify didn't confirm the evidence update. Check the dispute in your Shopify admin before trying again.",
    );
  }
  return { submitted: evidence.submitted, errors: [] };
}
