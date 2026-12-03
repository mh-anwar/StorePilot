import { describe, expect, it } from "vitest";
import { checklistFor } from "../../app/lib/disputes/evidence";
import { evidenceProgress, fixHint } from "../../app/lib/disputes/fix-hints";
import type { EvidenceItem, OrderSnapshot, RemoteDispute } from "../../app/lib/disputes/types";

const item = (key: string, status: EvidenceItem["status"], detail = ""): EvidenceItem => ({
  key,
  label: key,
  status,
  detail,
  weight: 10,
});

describe("fixHint", () => {
  it("has nothing to say about strong items", () => {
    expect(fixHint(item("delivery", "strong"))).toBeNull();
  });
  it("sends missing tracking back to Shopify, then refresh", () => {
    const hint = fixHint(item("tracking", "missing"))!;
    expect(hint.kind).toBe("refresh");
    expect(hint.text).toMatch(/Add tracking/);
    expect(hint.text).toMatch(/Refresh evidence/);
  });
  it("tells a fulfilled-without-tracking order to add tracking", () => {
    expect(fixHint(item("delivery", "weak", "Marked fulfilled without a tracking number."))!.kind).toBe("refresh");
    expect(fixHint(item("delivery", "weak", "Shipped with tracking, but the carrier has not confirmed delivery."))!.kind).toBe("response");
  });
  it("points policies at settings", () => {
    expect(fixHint(item("refund_policy", "missing"))!.kind).toBe("settings");
    expect(fixHint(item("shipping_policy", "weak"))!.text).toMatch(/settings/);
  });
  it("says what can't be changed after the payment", () => {
    for (const key of ["avs", "cvv", "history", "ip", "address_match"]) {
      expect(fixHint(item(key, "missing"))!.kind).toBe("response");
    }
  });
  it("points what only the merchant knows at their notes, and never offers to send the risk rating", () => {
    expect(fixHint(item("history", "missing"))!.text).toMatch(/Your notes for the bank/);
    expect(fixHint(item("communication", "weak"))!.text).toMatch(/Your notes for the bank/);
    expect(fixHint(item("returns", "missing"))!.kind).toBe("refresh");
    expect(fixHint(item("risk", "missing"))!.text).toMatch(/never sent to the bank/);
  });
  it("covers every key the checklist builder produces", () => {
    const keys = ["delivery", "tracking", "address_match", "avs", "cvv", "history", "ip", "refund_policy", "shipping_policy", "terms", "refund", "product", "digital_delivery", "returns", "communication", "risk"];
    for (const key of keys) {
      expect(fixHint(item(key, "missing")), key).not.toBeNull();
      expect(fixHint(item(key, "weak")), key).not.toBeNull();
    }
    expect(fixHint(item("something_new", "missing"))).toBeNull();
  });
});

describe("evidenceProgress", () => {
  it("counts items by status and the ones the merchant can still fix", () => {
    const p = evidenceProgress([
      item("delivery", "strong"),
      item("tracking", "missing"),
      item("avs", "missing"),
      item("refund_policy", "weak"),
    ]);
    expect(p).toEqual({ strong: 1, weak: 1, missing: 2, total: 4, fixable: 2 });
  });

  it("works on a real checklist: an unfulfilled order with no policies", () => {
    const d = { reason: "PRODUCT_NOT_RECEIVED", amountCents: 5000 } as RemoteDispute;
    const s = {
      lineItems: [{ title: "Tent", variantTitle: null, sku: "T1", quantity: 1, unitPriceCents: 5000, requiresShipping: true }],
      fulfillments: [],
      refunds: [],
      customer: null,
      billingAddress: null,
      shippingAddress: null,
      payment: { avsResultCode: null, cvvResultCode: null, browserIp: null },
      policies: { refund: null, shipping: null, terms: null },
      currencyCode: "USD",
    } as unknown as OrderSnapshot;
    const list = checklistFor(d, s);
    const p = evidenceProgress(list);
    expect(p.total).toBe(list.length);
    expect(p.strong).toBe(0);
    // delivery, tracking and the shipping policy can be fixed; history can't.
    expect(p.fixable).toBe(3);
    for (const i of list) expect(fixHint(i), i.key).not.toBeNull();
  });
});
