import { expect, it } from "vitest";
import { assess } from "../../app/lib/disputes/evidence";
import { clip, draftFromTemplate, FIELD_LIMIT, LETTER_LIMIT, type DraftContext } from "../../app/lib/disputes/draft/template";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";
import type { DisputeReason } from "../../app/lib/disputes/types";
function context(reason: DisputeReason): DraftContext {
  const dispute = makeDispute({ reason }); const snapshot = makeSnapshot();
  return { dispute, snapshot, assessment: assess(dispute, snapshot), shopName: "Canvas Store" };
}
it("trims and clips at field and custom limits", () => {
  expect(clip(" hello ")).toBe("hello");
  expect(clip("12345", 5)).toBe("12345");
  expect(clip("123456", 5)).toBe("1234…");
  expect(clip("word ".repeat(1000)).length).toBeLessThanOrEqual(FIELD_LIMIT);
});
it.each<[DisputeReason, string[]]>([
  ["FRAUDULENT", ["accessActivityLog"]],
  ["PRODUCT_UNACCEPTABLE", ["refundPolicyDisclosure", "refundRefusalExplanation"]],
  ["SUBSCRIPTION_CANCELLED", ["cancellationPolicyDisclosure", "cancellationRebuttal"]],
])("includes relevant fields for %s", (reason, keys) => {
  const fields = draftFromTemplate(context(reason));
  for (const key of keys) expect(fields).toHaveProperty(key, expect.any(String));
});
it("omits shippingAddress for digital orders", () => {
  const ctx = context("FRAUDULENT"); ctx.snapshot.lineItems.forEach(li => li.requiresShipping = false);
  expect(draftFromTemplate(ctx)).not.toHaveProperty("shippingAddress");
});
it("names the order and disputed amount in its letter", () => {
  const fields = draftFromTemplate(context("PRODUCT_NOT_RECEIVED"));
  expect(fields.uncategorizedText).toContain("#1001"); expect(fields.uncategorizedText).toContain("$125.00");
});
it("caps even an oversized letter at LETTER_LIMIT", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED"); ctx.snapshot.lineItems[0].title = "Large product description ".repeat(1000);
  expect(draftFromTemplate(ctx).uncategorizedText!.length).toBeLessThanOrEqual(LETTER_LIMIT);
});

// --- edge cases (bugs-evidence) ---
import { DISPUTE_REASONS, type OrderSnapshot } from "../../app/lib/disputes/types";
function sparse(): OrderSnapshot {
  return makeSnapshot({
    customer: { id: null, firstName: null, lastName: " ", email: null, ordersCount: 3, totalSpentCents: 0, createdAt: null },
    shippingAddress: { name: null, address1: null, address2: null, city: null, zip: null },
    billingAddress: null, lineItems: [],
    payment: { gateway: null, cardBrand: "Visa", last4: null, avsResultCode: null, cvvResultCode: null, browserIp: null },
    fulfillments: [{ status: "SUCCESS", displayStatus: "DELIVERED", createdAt: "2026-07-02T12:00:00Z", deliveredAt: null, trackingCompany: null, trackingNumber: null, trackingUrl: null }],
    policies: { refund: null, shipping: null, terms: null },
  });
}
it.each(DISPUTE_REASONS)("writes clean text for %s with sparse data", reason => {
  for (const snapshot of [sparse(), makeSnapshot({ fulfillments: [], refunds: [] })]) {
    const dispute = makeDispute({ reason });
    const fields = draftFromTemplate({ dispute, snapshot, assessment: assess(dispute, snapshot), shopName: "Canvas Store" });
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value !== "string") continue;
      expect(value, key).not.toMatch(/undefined|null|NaN|Invalid Date|unknown date|\?\?\?\?/);
      expect(value, key).not.toMatch(/ for \.| to (,| on| \.|\.)|^- *$/m);
      expect(value, key).not.toMatch(/\s\./);
    }
  }
});
it("never gives the ship date as the delivery date", () => {
  const letter = draftFromTemplate(context("PRODUCT_NOT_RECEIVED")).uncategorizedText!;
  expect(letter).toContain("delivered to 10 King Street, Toronto, M5V 1A1 on Jul 5, 2026");
  const ctx = context("PRODUCT_NOT_RECEIVED"); ctx.snapshot.fulfillments[0].deliveredAt = null;
  const text = draftFromTemplate(ctx).uncategorizedText!;
  expect(text).toContain("was delivered to 10 King Street, Toronto, M5V 1A1.");
  expect(text).not.toContain("on Jul 2, 2026.");
});
it("says when only some shipments were delivered", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.fulfillments.push({ ...ctx.snapshot.fulfillments[0], displayStatus: "IN_TRANSIT", deliveredAt: null, trackingNumber: "1ZOTHER" });
  const text = draftFromTemplate(ctx).uncategorizedText!;
  expect(text).toContain("shipped in 2 shipments; 1 was confirmed delivered");
  expect(text).not.toContain("The order shipped on Jul 2, 2026 via UPS (tracking 1Z123456789) and was delivered");
});
it("calls an inquiry an inquiry", () => {
  const ctx = context("UNRECOGNIZED"); ctx.dispute.type = "INQUIRY";
  expect(draftFromTemplate(ctx).uncategorizedText).toMatch(/unrecognized charge inquiry of \$125\.00/);
  expect(draftFromTemplate(context("UNRECOGNIZED")).uncategorizedText).toMatch(/unrecognized charge chargeback of/);
});
it("doesn't claim a tracking record for an unshipped order", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED"); ctx.snapshot.fulfillments = [];
  expect(draftFromTemplate(ctx).uncategorizedText).not.toContain("tracking record");
});
it("labels each supporting point", () => {
  expect(draftFromTemplate(context("PRODUCT_NOT_RECEIVED")).uncategorizedText).toContain("- Shipping policy: Published on the store");
});
it("calls a partial refund partial and mentions a refund for any reason", () => {
  const ctx = context("CREDIT_NOT_PROCESSED"); ctx.snapshot.refunds = [{ amountCents: 2500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  const fields = draftFromTemplate(ctx);
  expect(fields.uncategorizedText).toContain("A partial refund of $25.00 was issued on Jul 8, 2026.");
  expect(fields.refundRefusalExplanation).toContain("partial refund of $25.00");
  const pnr = context("PRODUCT_NOT_RECEIVED"); pnr.snapshot.refunds = [{ amountCents: 12500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  expect(draftFromTemplate(pnr).uncategorizedText).toContain("A refund of $125.00 was issued on Jul 8, 2026.");
});
it.each<DisputeReason>(["CUSTOMER_INITIATED", "BANK_CANNOT_PROCESS", "INCORRECT_ACCOUNT_DETAILS", "INSUFFICIENT_FUNDS", "GENERAL"])("sends the activity log and refund policy the %s checklist scores", reason => {
  const fields = draftFromTemplate(context(reason));
  expect(fields.accessActivityLog).toContain("AVS result Y");
  expect(fields.refundPolicyDisclosure).toContain("Returns are accepted");
});
it("clips without splitting an emoji or dropping a long final word", () => {
  const emoji = clip("ab😀cd", 4); // the cut lands inside the emoji
  expect(emoji).toBe("ab…");
  expect(() => encodeURIComponent(emoji)).not.toThrow();
  const url = "See https://example.com/" + "x".repeat(3000);
  const clipped = clip(url);
  expect(clipped.length).toBe(FIELD_LIMIT);
  expect(clipped.startsWith("See https://example.com/xxx")).toBe(true);
  expect(clip("one two three", 9)).toBe("one two…");
  expect(clip("日本語のテキスト", 5)).toBe("日本語の…");
});
