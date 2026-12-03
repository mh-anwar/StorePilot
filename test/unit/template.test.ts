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

// --- optional evidence and merchant notes (Dec 2026) -------------------------
it("puts the merchant's notes in the letter, before the evidence list", () => {
  const ctx = { ...context("PRODUCT_NOT_RECEIVED"), merchantNotes: "  Customer emailed on Jul 6: \"the bag arrived, thanks\".  " };
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter).toContain("Our records of contact with the customer:\nCustomer emailed on Jul 6: \"the bag arrived, thanks\".");
  expect(letter.indexOf("Our records")).toBeLessThan(letter.indexOf("Supporting evidence"));
  expect(draftFromTemplate({ ...ctx, merchantNotes: "  " }).uncategorizedText).not.toContain("Our records");
});
it("never sends staff timeline comments to the bank", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.timeline = [{ createdAt: "2026-07-06", kind: "comment", message: "Internal: probably a scammer", author: "staff" }];
  expect(JSON.stringify(draftFromTemplate(ctx))).not.toContain("scammer");
});
it("cites the carrier's delivered scan and place", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.fulfillments[0].events = [{ status: "DELIVERED", happenedAt: "2026-07-06T17:00:00Z", message: null, location: "Toronto, ON" }];
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("The carrier recorded it as delivered in Toronto, ON on Jul 6, 2026.");
});
it("describes digital delivery for orders with nothing to ship", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.lineItems.forEach((li) => (li.requiresShipping = false));
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("delivered digitally on Jul 2, 2026");
});
it("uses counted history, account age, browsing and low risk for fraud", () => {
  const ctx = context("FRAUDULENT");
  Object.assign(ctx.snapshot, {
    customerHistory: { priorOrders: 3, priorGoodOrders: 3, priorDisputed: 0, priorRefunded: 0, firstOrderAt: "2025-02-01T00:00:00Z", sampled: 4 },
    journey: { customerOrderIndex: 4, daysToConversion: 3, firstVisit: { occurredAt: null, source: "google", landingPage: null, referrerUrl: null }, lastVisit: null },
    risk: { level: "LOW", recommendation: "ACCEPT", facts: [] },
  });
  const fields = draftFromTemplate(ctx);
  expect(fields.uncategorizedText).toContain("3 earlier paid and fulfilled order(s) with no disputes");
  expect(fields.uncategorizedText).toContain("the customer account was opened on Jan 1, 2025");
  expect(fields.uncategorizedText).toContain("first visited the store 3 days before buying, from google");
  expect(fields.accessActivityLog).toContain("Shopify's fraud analysis rated the order low risk.");
  ctx.snapshot.risk = { level: "HIGH", recommendation: "CANCEL", facts: [] };
  expect(draftFromTemplate(ctx).accessActivityLog).not.toContain("fraud analysis");
});
it("only says no return was started when returns were actually read", () => {
  const ctx = context("PRODUCT_UNACCEPTABLE");
  expect(draftFromTemplate(ctx).uncategorizedText).not.toContain("never started");
  ctx.snapshot.returns = [];
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("the customer never started one");
  ctx.snapshot.returns = [{ name: "#1001-R1", status: "DECLINED", createdAt: null, closedAt: null, totalQuantity: 1 }];
  expect(draftFromTemplate(ctx).refundRefusalExplanation).toMatch(/\(#1001-R1\) was declined/);
  ctx.snapshot.returns = [{ name: null, status: "OPEN", createdAt: null, closedAt: null, totalQuantity: 1 }];
  expect(draftFromTemplate(ctx).refundRefusalExplanation).toMatch(/^A return is in progress/);
});
it("explains an edited order in a duplicate dispute", () => {
  const ctx = context("DUPLICATE");
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("was charged once");
  ctx.snapshot.edited = true;
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("was edited after it was placed");
});
