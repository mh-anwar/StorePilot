import { describe, expect, it } from "vitest";
import { changesDispute, mergeDisputeUpdate, statusRank, type ExistingDispute } from "../../app/lib/disputes/merge-update";
import type { RemoteDispute } from "../../app/lib/disputes/types";
import { disputeFromWebhook, disputeProvenance, normalizeDispute, type DisputeWebhookPayload, type RawDispute } from "../../app/lib/shopify/normalize";

const T0 = "2026-11-01T10:00:00.000Z";
const DUE = "2026-11-20T23:59:00.000Z";
const FINAL = "2026-12-05T12:00:00.000Z";
const SENT = "2026-11-10T09:00:00.000Z";

function existing(over: Partial<ExistingDispute> = {}): ExistingDispute {
  return {
    status: "NEEDS_RESPONSE",
    type: "CHARGEBACK",
    reason: "PRODUCT_NOT_RECEIVED",
    networkReasonCode: "13.1",
    amountCents: 18900,
    currencyCode: "EUR",
    initiatedAt: new Date(T0),
    evidenceDueBy: new Date(DUE),
    evidenceSentOn: null,
    finalizedOn: null,
    evidenceId: "gid://shopify/ShopifyPaymentsDisputeEvidence/1",
    orderId: "gid://shopify/Order/1",
    orderName: "#1001",
    ...over,
  };
}

/** A late REST webhook body with the given fields (re-read failed). */
function payload(over: Partial<DisputeWebhookPayload> = {}): RemoteDispute {
  return disputeFromWebhook({
    id: 1,
    admin_graphql_api_id: "gid://shopify/ShopifyPaymentsDispute/1",
    order_id: 1,
    amount: "189.00",
    currency: "EUR",
    reason: "product_not_received",
    status: "needs_response",
    initiated_at: T0,
    evidence_due_by: DUE,
    ...over,
  });
}

/** A fresh GraphQL read. */
function graphql(over: Partial<RawDispute> = {}): RemoteDispute {
  return normalizeDispute({
    id: "gid://shopify/ShopifyPaymentsDispute/1",
    type: "CHARGEBACK",
    status: "NEEDS_RESPONSE",
    reasonDetails: { reason: "PRODUCT_NOT_RECEIVED", networkReasonCode: "13.1" },
    amount: { amount: "189.00", currencyCode: "EUR" },
    initiatedAt: T0,
    evidenceDueBy: DUE,
    evidenceSentOn: null,
    finalizedOn: null,
    disputeEvidence: { id: "gid://shopify/ShopifyPaymentsDisputeEvidence/1" },
    order: { id: "gid://shopify/Order/1", name: "#1001" },
    ...over,
  } as RawDispute);
}

describe("provenance", () => {
  it("tags webhook bodies and GraphQL reads, and unknown statuses", () => {
    expect(disputeProvenance(payload())).toEqual({ fromPayload: true, statusKnown: true });
    expect(disputeProvenance(payload({ status: "prevented" }))).toEqual({ fromPayload: true, statusKnown: false });
    expect(disputeProvenance(graphql())).toEqual({ fromPayload: false, statusKnown: true });
    expect(disputeProvenance(graphql({ status: "SOMETHING_NEW" }))).toEqual({ fromPayload: false, statusKnown: false });
    // Still defaults to NEEDS_RESPONSE, so a brand-new dispute is never hidden.
    expect(payload({ status: "prevented" }).status).toBe("NEEDS_RESPONSE");
  });

  it("ranks statuses", () => {
    expect(statusRank("NEEDS_RESPONSE")).toBeLessThan(statusRank("UNDER_REVIEW"));
    for (const s of ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"]) expect(statusRank(s)).toBe(2);
  });
});

describe("a stale webhook body never moves a dispute backwards", () => {
  for (const final of ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"]) {
    for (const stale of ["needs_response", "under_review"]) {
      it(`${final} stays ${final} after a late ${stale}`, () => {
        const m = mergeDisputeUpdate(existing({ status: final, finalizedOn: new Date(FINAL) }), payload({ status: stale, finalized_on: null }));
        expect(m.status).toBe(final);
        expect(m.finalizedOn?.toISOString()).toBe(FINAL);
      });
    }
  }

  it("under review stays under review after a late needs_response, even without evidenceSentOn", () => {
    expect(mergeDisputeUpdate(existing({ status: "UNDER_REVIEW" }), payload()).status).toBe("UNDER_REVIEW");
  });

  it("a submitted dispute isn't reopened", () => {
    const m = mergeDisputeUpdate(existing({ status: "UNDER_REVIEW", evidenceSentOn: new Date(SENT) }), payload({ evidence_sent_on: null }));
    expect(m.status).toBe("UNDER_REVIEW");
    expect(m.evidenceSentOn?.toISOString()).toBe(SENT);
  });

  it("moves forward normally", () => {
    expect(mergeDisputeUpdate(existing(), payload({ status: "under_review" })).status).toBe("UNDER_REVIEW");
    const won = mergeDisputeUpdate(existing({ status: "UNDER_REVIEW" }), payload({ status: "won", finalized_on: FINAL }));
    expect(won.status).toBe("WON");
    expect(won.finalizedOn?.toISOString()).toBe(FINAL);
  });

  it("one final outcome can replace another (won reversed to lost)", () => {
    const m = mergeDisputeUpdate(existing({ status: "WON", finalizedOn: new Date(FINAL) }), payload({ status: "lost", finalized_on: FINAL }));
    expect(m.status).toBe("LOST");
  });

  it("never nulls a field we already have", () => {
    const m = mergeDisputeUpdate(
      existing({ status: "UNDER_REVIEW", evidenceSentOn: new Date(SENT) }),
      payload({ status: "under_review", evidence_due_by: null, evidence_sent_on: null, network_reason_code: null, order_id: null, initiated_at: undefined }),
    );
    expect(m.evidenceDueBy?.toISOString()).toBe(DUE);
    expect(m.evidenceSentOn?.toISOString()).toBe(SENT);
    expect(m.networkReasonCode).toBe("13.1");
    expect(m.orderId).toBe("gid://shopify/Order/1");
    expect(m.orderName).toBe("#1001");
    expect(m.evidenceId).toBe("gid://shopify/ShopifyPaymentsDisputeEvidence/1");
    expect(m.initiatedAt.toISOString()).toBe(T0); // not "now"
  });

  it("a body missing amount, currency, type and reason doesn't reset them to defaults", () => {
    const m = mergeDisputeUpdate(
      existing({ type: "INQUIRY" }),
      payload({ amount: undefined, currency: undefined, reason: undefined, type: undefined }),
    );
    expect(m).toMatchObject({ amountCents: 18900, currencyCode: "EUR", type: "INQUIRY", reason: "PRODUCT_NOT_RECEIVED" });
  });
});

describe("unknown statuses", () => {
  it("keep the stored status instead of becoming needs response (payload)", () => {
    const m = mergeDisputeUpdate(existing({ status: "UNDER_REVIEW", evidenceSentOn: new Date(SENT) }), payload({ status: "prevented" }));
    expect(m.status).toBe("UNDER_REVIEW");
  });
  it("keep the stored status (GraphQL)", () => {
    const m = mergeDisputeUpdate(existing({ status: "WON", finalizedOn: new Date(FINAL) }), graphql({ status: "SOMETHING_NEW", finalizedOn: null }));
    expect(m.status).toBe("WON");
    expect(m.finalizedOn?.toISOString()).toBe(FINAL);
  });
  it("a missing status in a body keeps the stored one", () => {
    expect(mergeDisputeUpdate(existing({ status: "UNDER_REVIEW" }), payload({ status: undefined })).status).toBe("UNDER_REVIEW");
  });
});

describe("a fresh GraphQL read", () => {
  it("may move under review back to needs response when we never sent evidence", () => {
    expect(mergeDisputeUpdate(existing({ status: "UNDER_REVIEW" }), graphql()).status).toBe("NEEDS_RESPONSE");
  });
  it("still can't reopen a closed or submitted dispute", () => {
    expect(mergeDisputeUpdate(existing({ status: "LOST", finalizedOn: new Date(FINAL) }), graphql({ status: "UNDER_REVIEW" })).status).toBe("LOST");
    expect(mergeDisputeUpdate(existing({ status: "UNDER_REVIEW", evidenceSentOn: new Date(SENT) }), graphql()).status).toBe("UNDER_REVIEW");
  });
  it("corrects amount, currency, type and reason", () => {
    const m = mergeDisputeUpdate(
      existing({ amountCents: 0, currencyCode: "USD", reason: "GENERAL" }),
      graphql({ type: "INQUIRY" } as Partial<RawDispute>),
    );
    expect(m).toMatchObject({ amountCents: 18900, currencyCode: "EUR", type: "INQUIRY", reason: "PRODUCT_NOT_RECEIVED" });
  });
});

describe("changesDispute (sync and reconcile skip writes that change nothing)", () => {
  it("is false when a re-read says what we already have, true when anything moved", () => {
    expect(changesDispute(existing(), mergeDisputeUpdate(existing(), graphql()))).toBe(false);
    expect(changesDispute(existing(), mergeDisputeUpdate(existing(), payload()))).toBe(false);
    expect(changesDispute(existing(), mergeDisputeUpdate(existing(), graphql({ status: "UNDER_REVIEW", evidenceSentOn: SENT })))).toBe(true);
    expect(changesDispute(existing(), mergeDisputeUpdate(existing(), graphql({ evidenceDueBy: "2026-11-21T23:59:00.000Z" })))).toBe(true);
    expect(changesDispute(existing({ evidenceId: null }), mergeDisputeUpdate(existing({ evidenceId: null }), graphql()))).toBe(true);
  });
});
