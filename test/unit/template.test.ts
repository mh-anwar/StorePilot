import { describe, expect, it } from "vitest";
import { assess } from "../../app/lib/disputes/evidence";
import { clip, draftFacts, draftFromTemplate, FIELD_LIMIT, LETTER_LIMIT, plainText, templateNotes, type DraftContext } from "../../app/lib/disputes/draft/template";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";
import { DISPUTE_REASONS, type DisputeReason, type EvidenceFields, type OrderSnapshot } from "../../app/lib/disputes/types";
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

// --- per-reason properties of the letter ---------------------------------------

const BAD_TOKENS = /undefined|\bnull\b|NaN|\[object Object\]|unknown date|\?\?\?\?/;
function textFields(fields: EvidenceFields): [string, string][] {
  return Object.entries(fields).filter((e): e is [string, string] => typeof e[1] === "string");
}
function sparse(reason: DisputeReason): DraftContext {
  const ctx = context(reason);
  const s = ctx.snapshot;
  s.customer = null; s.billingAddress = null; s.shippingAddress = null; s.fulfillments = [];
  s.payment = { gateway: null, cardBrand: null, last4: null, avsResultCode: null, cvvResultCode: null, browserIp: null };
  s.policies = { refund: null, shipping: null, terms: null }; s.sourceName = null;
  ctx.assessment = assess(ctx.dispute, s);
  return ctx;
}

describe.each(DISPUTE_REASONS)("%s draft", (reason) => {
  it("is structured, within limits and free of placeholder tokens", () => {
    for (const ctx of [context(reason), sparse(reason)]) {
      const fields = draftFromTemplate(ctx);
      const letter = fields.uncategorizedText!;
      expect(letter.length).toBeLessThanOrEqual(LETTER_LIMIT);
      expect(letter).toMatch(/^Canvas Store disputes the \$125\.00 chargeback on order #1001/);
      expect(letter).toContain("Facts:\n1. Order #1001 was placed");
      expect(letter.trim().split("\n").pop()).toMatch(/^We ask that the chargeback be reversed/);
      for (const [key, value] of textFields(fields)) {
        expect(value, key).not.toMatch(BAD_TOKENS);
        expect(value.length, key).toBeLessThanOrEqual(key === "uncategorizedText" ? LETTER_LIMIT : FIELD_LIMIT);
      }
      expect(templateNotes(ctx).length).toBeLessThanOrEqual(4);
    }
  });
  it("cites tracking only when the pack has it", () => {
    const ctx = context(reason);
    const letter = draftFromTemplate(ctx).uncategorizedText!;
    if (["PRODUCT_NOT_RECEIVED", "FRAUDULENT", "PRODUCT_UNACCEPTABLE", "GENERAL"].includes(reason)) {
      expect(letter).toContain("1Z123456789");
      expect(letter).toContain("Jul 5, 2026");
    }
    const bare = sparse(reason);
    const text = Object.values(draftFromTemplate(bare)).join("\n");
    expect(text).not.toMatch(/1Z123456789|tracking|delivered|AVS|CVV|IP address|192\.0\.2\.1|UPS/);
  });
  it("words an inquiry as a request to close it", () => {
    const ctx = context(reason); ctx.dispute.type = "INQUIRY";
    const letter = draftFromTemplate(ctx).uncategorizedText!;
    expect(letter).toMatch(/^Canvas Store is responding to the \$125\.00 inquiry/);
    expect(letter).toContain("closed without a chargeback");
    expect(letter).not.toContain("chargeback be reversed");
  });
});

describe("reason-specific content", () => {
  it("product not received leads with carrier, tracking, delivery date and address", () => {
    const letter = draftFromTemplate(context("PRODUCT_NOT_RECEIVED")).uncategorizedText!;
    const summary = letter.split("\n\n")[0];
    expect(summary).toContain("UPS (tracking 1Z123456789)"); expect(summary).toContain("Jul 5, 2026");
    expect(letter).toContain("to 10 King Street, Toronto, ON M5V 1A1, CA");
    expect(letter).toContain("billing address, which the card issuer verified");
  });
  it("product not received without delivery says only that it shipped", () => {
    const ctx = context("PRODUCT_NOT_RECEIVED");
    Object.assign(ctx.snapshot.fulfillments[0], { displayStatus: "IN_TRANSIT", deliveredAt: null });
    const letter = draftFromTemplate(ctx).uncategorizedText!;
    expect(letter).not.toMatch(/delivered (on|to)/);
    expect(letter).toContain("shipped on Jul 2, 2026 via UPS with tracking number 1Z123456789");
    expect(templateNotes(ctx)[0]).toMatch(/not confirmed delivery/);
  });
  it("fraud cites AVS, CVV, IP and history, and omits signals that failed", () => {
    const fields = draftFromTemplate(context("FRAUDULENT"));
    expect(fields.uncategorizedText).toMatch(/AVS Y/); expect(fields.uncategorizedText).toMatch(/CVV M/);
    expect(fields.uncategorizedText).toContain("192.0.2.1"); expect(fields.uncategorizedText).toContain("3 besides this one");
    expect(fields.accessActivityLog).toContain("Shipping address is the same as the billing address.");
    const ctx = context("FRAUDULENT"); ctx.snapshot.payment.avsResultCode = "N"; ctx.snapshot.payment.cvvResultCode = "N";
    const letter = draftFromTemplate(ctx).uncategorizedText!;
    expect(letter).not.toMatch(/AVS N|CVV N|security code was entered correctly|issuer matched/);
  });
  it("does not claim undisputed history or customer contact it can't see", () => {
    for (const reason of DISPUTE_REASONS) {
      const text = Object.values(draftFromTemplate(context(reason))).join("\n");
      expect(text).not.toMatch(/without dispute|never contacted|did not (contact|request|follow)|no record of a cancellation|matched (their|its) (product )?listing/i);
    }
  });
  it("credit not processed with a full refund asks to avoid a double refund", () => {
    const ctx = context("CREDIT_NOT_PROCESSED");
    ctx.snapshot.refunds = [{ createdAt: "2026-07-12T00:00:00Z", amountCents: 12500, note: null }];
    const fields = draftFromTemplate(ctx);
    expect(fields.uncategorizedText).toContain("A refund of $125.00 was already issued on Jul 12, 2026");
    expect(fields.uncategorizedText).toContain("double refund");
    expect(fields.refundRefusalExplanation).toContain("covers the disputed amount");
  });
  it("credit not processed with a partial refund states the remainder", () => {
    const ctx = context("CREDIT_NOT_PROCESSED");
    ctx.snapshot.refunds = [{ createdAt: "2026-07-12T00:00:00Z", amountCents: 2500, note: null }];
    expect(draftFromTemplate(ctx).refundRefusalExplanation).toContain("The remaining $100.00 was not refunded");
  });
  it("subscription cancelled quotes terms and drops the terms field when none are published", () => {
    const fields = draftFromTemplate(context("SUBSCRIPTION_CANCELLED"));
    expect(fields.cancellationPolicyDisclosure).toContain("next scheduled billing date");
    const ctx = context("SUBSCRIPTION_CANCELLED"); ctx.snapshot.policies.terms = null;
    const bare = draftFromTemplate(ctx);
    expect(bare).not.toHaveProperty("cancellationPolicyDisclosure");
    expect(bare.uncategorizedText).not.toContain("cancellation policy field");
    expect(bare.cancellationRebuttal).not.toContain("cancellation policy field");
    expect(templateNotes(ctx).join(" ")).toContain("no terms of service");
  });
  it("duplicate names this order only and asks the merchant for the other one", () => {
    const ctx = context("DUPLICATE");
    expect(draftFromTemplate(ctx).uncategorizedText).toContain("This charge is for order #1001 only");
    expect(templateNotes(ctx)[0]).toMatch(/other order number/);
  });
  it("keeps the request when facts overflow the letter limit", () => {
    const ctx = context("FRAUDULENT");
    ctx.snapshot.lineItems = Array.from({ length: 40 }, (_, i) => ({ ...ctx.snapshot.lineItems[0], title: `Item ${i} `.repeat(80) }));
    ctx.snapshot.fulfillments = Array.from({ length: 3 }, () => ({ ...ctx.snapshot.fulfillments[0], trackingUrl: "https://t.example/" + "x".repeat(500) }));
    const letter = draftFromTemplate(ctx).uncategorizedText!;
    expect(letter.length).toBeLessThanOrEqual(LETTER_LIMIT);
    expect(letter).toContain("We ask that the chargeback be reversed");
    expect(draftFacts(ctx).every((f) => f.length <= 600)).toBe(true);
  });
  it("turns Shopify policy HTML into plain text", () => {
    expect(plainText("<p>Returns &amp; refunds</p><ul><li>30&nbsp;days</li><li>Unused</li></ul><script>x()</script>")).toBe("Returns & refunds\n- 30 days\n- Unused");
    const ctx = context("PRODUCT_UNACCEPTABLE"); ctx.snapshot.policies.refund = "<p>Return within <strong>30 days</strong>.</p>";
    expect(draftFromTemplate(ctx).refundPolicyDisclosure).toMatch(/Return within 30 days\.$/);
  });
});

// --- edge cases (bugs-evidence), adapted to the summary / facts / request letter ---
function sparseSnapshot(): OrderSnapshot {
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
  for (const snapshot of [sparseSnapshot(), makeSnapshot({ fulfillments: [], refunds: [] })]) {
    const dispute = makeDispute({ reason });
    const fields = draftFromTemplate({ dispute, snapshot, assessment: assess(dispute, snapshot), shopName: "Canvas Store" });
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value !== "string") continue;
      expect(value, key).not.toMatch(/undefined|null|NaN|Invalid Date|unknown date|\?\?\?\?/);
      expect(value, key).not.toMatch(/ for \.| to (,| on| \.|\.)|^- *$|^\d+\. *$/m);
      expect(value, key).not.toMatch(/\s\./);
    }
    // No line items is not the same as a digital order.
    expect(fields.uncategorizedText).not.toContain("do not ship");
  }
});
it("never gives the ship date as the delivery date", () => {
  const letter = draftFromTemplate(context("PRODUCT_NOT_RECEIVED")).uncategorizedText!;
  expect(letter).toContain("recorded the package as delivered on Jul 5, 2026 to 10 King Street, Toronto, ON M5V 1A1, CA");
  const ctx = context("PRODUCT_NOT_RECEIVED"); ctx.snapshot.fulfillments[0].deliveredAt = null;
  const text = draftFromTemplate(ctx).uncategorizedText!;
  expect(text).toContain("recorded the package as delivered to 10 King Street, Toronto, ON M5V 1A1, CA.");
  expect(text).not.toMatch(/delivered[^.\n]* on Jul 2, 2026/);
});
it("doesn't name a delivery address it doesn't have", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.shippingAddress = { name: null, address1: " ", address2: null, city: null, zip: null };
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter).not.toContain("shipping address");
  expect(letter).not.toMatch(/ to (,| on| \.|\.)/);
});
it("says when only some shipments were delivered", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.snapshot.fulfillments.push({ ...ctx.snapshot.fulfillments[0], displayStatus: "IN_TRANSIT", deliveredAt: null, trackingNumber: "1ZOTHER" });
  const text = draftFromTemplate(ctx).uncategorizedText!;
  expect(text.split("\n\n")[0]).toContain("Part of the order (1 of 2 shipments) was recorded as delivered");
  expect(text).not.toContain("recorded the order as delivered");
  expect(text).toContain("UPS shows the package as in transit.");
});
it("calls an inquiry an inquiry", () => {
  const ctx = context("UNRECOGNIZED"); ctx.dispute.type = "INQUIRY";
  const text = Object.values(draftFromTemplate(ctx)).filter((v) => typeof v === "string").join("\n");
  expect(text).toMatch(/responding to the \$125\.00 inquiry on order #1001/);
  expect(text).not.toMatch(/(the|this) chargeback|dispute(s|d)? the/i);
  expect(draftFromTemplate(context("UNRECOGNIZED")).uncategorizedText).toMatch(/disputes the \$125\.00 chargeback/);
});
it("doesn't claim a tracking record or shipment for an unshipped order", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED"); ctx.snapshot.fulfillments = [];
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter).not.toContain("tracking record");
  // The store's own shipping policy may mention tracking; nothing else may.
  const ours = letter.split("\n").filter((l) => !l.includes("shipping policy says")).join("\n");
  expect(ours).not.toMatch(/tracking|shipped|delivered|fulfilled/i);
});
it("every fact stands on its own, with its source named", () => {
  const letter = draftFromTemplate(context("PRODUCT_NOT_RECEIVED")).uncategorizedText!;
  expect(letter).toContain('Our published shipping policy says: "');
  const facts = letter.split("\n").filter((l) => /^\d+\. /.test(l));
  expect(facts.length).toBeGreaterThan(2);
  for (const f of facts) expect(f).toMatch(/^\d+\. [A-Z].{10,}[.”"]$/);
});
it("calls a partial refund partial and mentions a refund for any reason", () => {
  const ctx = context("CREDIT_NOT_PROCESSED"); ctx.snapshot.refunds = [{ amountCents: 2500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  const fields = draftFromTemplate(ctx);
  expect(fields.uncategorizedText).toContain("A partial refund of $25.00 was issued on Jul 8, 2026.");
  expect(fields.refundRefusalExplanation).toContain("partial refund of $25.00");
  const pnr = context("PRODUCT_NOT_RECEIVED"); pnr.snapshot.refunds = [{ amountCents: 12500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  const full = draftFromTemplate(pnr).uncategorizedText!;
  expect(full).toContain("A refund of $125.00 covering the disputed amount was already issued on Jul 8, 2026.");
  expect(full).toContain("Refund issued on order #1001: $125.00 on Jul 8, 2026.");
  expect(full).toContain("double refund");
  const fraud = context("FRAUDULENT"); fraud.snapshot.refunds = [{ amountCents: 2500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  const partial = draftFromTemplate(fraud).uncategorizedText!;
  expect(partial).toContain("Partial refund issued on order #1001: $25.00 on Jul 8, 2026. The remaining $100.00 of the disputed amount was not refunded.");
  expect(partial).not.toContain("double refund");
});
it("doesn't call a refund in another currency partial or full", () => {
  const ctx = context("CREDIT_NOT_PROCESSED"); ctx.snapshot.currencyCode = "CAD";
  ctx.snapshot.refunds = [{ amountCents: 2500, createdAt: "2026-07-08T00:00:00Z", note: null }];
  const fields = draftFromTemplate(ctx);
  expect(Object.values(fields).join("\n")).not.toMatch(/partial|remaining|covering the disputed/i);
  expect(fields.uncategorizedText).toContain("A refund of CA$25.00 was issued on Jul 8, 2026.");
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

// --- optional evidence and merchant notes (Dec 2026) -------------------------
it("puts the merchant's notes in the letter, after the facts and before the request", () => {
  const ctx = { ...context("PRODUCT_NOT_RECEIVED"), merchantNotes: "  Customer emailed on Jul 6: \"the bag arrived, thanks\".  " };
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter).toContain("Our records of contact with the customer:\nCustomer emailed on Jul 6: \"the bag arrived, thanks\".");
  expect(letter.indexOf("Our records")).toBeGreaterThan(letter.indexOf("Facts:"));
  expect(letter.indexOf("Our records")).toBeLessThan(letter.indexOf("We ask that"));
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
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("UPS recorded the package as delivered in Toronto, ON on Jul 6, 2026 to 10 King Street");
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
  expect(fields.uncategorizedText).toContain("3 earlier paid and fulfilled order(s) with us, none of them disputed");
  expect(fields.uncategorizedText).toContain("The customer account was opened on Jan 1, 2025");
  expect(fields.uncategorizedText).toContain("first visited the store 3 days before buying, from google");
  // Shopify's risk rating only feeds the score; it is never sent to the bank.
  expect(JSON.stringify(fields)).not.toMatch(/fraud analysis|low risk/);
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
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("This charge is for order #1001 only");
  expect(draftFromTemplate(ctx).uncategorizedText).not.toContain("edited");
  ctx.snapshot.edited = true;
  expect(draftFromTemplate(ctx).uncategorizedText).toContain("was edited after it was placed");
});
it("keeps the merchant's notes and the request when facts must be dropped to fit", () => {
  const ctx = { ...context("PRODUCT_NOT_RECEIVED"), merchantNotes: "Customer emailed on Jul 6 to confirm the bag arrived. " .repeat(36).trim() };
  ctx.snapshot.lineItems[0].title = "Very long product title ".repeat(200);
  ctx.snapshot.policies.shipping = "Tracked shipping on every order. ".repeat(50);
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter.length).toBeLessThanOrEqual(LETTER_LIMIT);
  expect(letter).toContain(`Our records of contact with the customer:\n${ctx.merchantNotes}`);
  expect(letter.trimEnd().endsWith("returned to Canvas Store.")).toBe(true);
});
it("clips notes before the request only once every fact is gone", () => {
  const ctx = { ...context("PRODUCT_NOT_RECEIVED"), merchantNotes: "word ".repeat(1000), supportEmail: `${"x".repeat(2400)}@example.com` };
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter.length).toBeLessThanOrEqual(LETTER_LIMIT);
  expect(letter).not.toContain("Facts:");
  expect(letter).toMatch(/Our records of contact with the customer:\n(word )+word…\n\nWe ask that the chargeback be reversed/);
  expect(letter.trimEnd().endsWith("@example.com.")).toBe(true);
});
it("says when the carrier attempted delivery, with place and date", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  Object.assign(ctx.snapshot.fulfillments[0], { displayStatus: "IN_TRANSIT", deliveredAt: null, events: [{ status: "ATTEMPTED_DELIVERY", happenedAt: "2026-07-05T15:00:00Z", message: null, location: "Toronto, ON" }] });
  const letter = draftFromTemplate(ctx).uncategorizedText!;
  expect(letter).toContain("UPS attempted delivery on Jul 5, 2026 in Toronto, ON.");
  expect(letter).not.toMatch(/recorded the (package|order) as delivered/);
});
it("leaves history out when an earlier order was disputed", () => {
  const ctx = context("FRAUDULENT");
  ctx.snapshot.customerHistory = { priorOrders: 3, priorGoodOrders: 2, priorDisputed: 1, priorRefunded: 0, firstOrderAt: "2025-02-01T00:00:00Z", sampled: 4 };
  const fields = draftFromTemplate(ctx);
  expect(fields.uncategorizedText).not.toMatch(/earlier (paid|undisputed)|orders in total/);
  expect(fields.accessActivityLog).not.toMatch(/earlier paid|orders since/);
});
it("states returns as numbered facts only when the pack read them", () => {
  const ctx = context("CREDIT_NOT_PROCESSED");
  expect(draftFacts(ctx).join(" ")).not.toMatch(/return/i);
  ctx.snapshot.returns = [{ name: "#1001-R1", status: "CLOSED", createdAt: "2026-07-08T00:00:00Z", closedAt: "2026-07-12T00:00:00Z", totalQuantity: 1 }];
  expect(draftFacts(ctx)).toContain("Return #1001-R1 was received and closed on Jul 12, 2026.");
  ctx.snapshot.returns = [];
  expect(draftFacts(ctx)).toContain("Shopify shows no return requested on order #1001; the customer never started one.");
});
it("describes a digital order's fulfillment date in the activity log, not a shipment", () => {
  const ctx = context("FRAUDULENT");
  ctx.snapshot.lineItems.forEach((li) => { li.requiresShipping = false; li.isGiftCard = true; });
  ctx.snapshot.fulfillments[0] = { ...ctx.snapshot.fulfillments[0], displayStatus: null, deliveredAt: null, trackingCompany: null, trackingNumber: null, trackingUrl: null };
  const fields = draftFromTemplate(ctx);
  expect(fields.accessActivityLog).toContain("delivered digitally on Jul 2, 2026 (gift card issued)");
  expect(fields.uncategorizedText).toContain("delivered digitally on Jul 2, 2026");
});
it("stops asking for customer emails once the merchant wrote notes", () => {
  const ctx = context("FRAUDULENT");
  expect(templateNotes(ctx).join(" ")).toMatch(/contacted you after buying/);
  expect(templateNotes({ ...ctx, merchantNotes: "Customer called on Jul 3." }).join(" ")).not.toMatch(/contacted you after buying/);
});
it("counts days to the dispute from the carrier's delivered scan, like the shipment fact", () => {
  const ctx = context("PRODUCT_NOT_RECEIVED");
  ctx.dispute.initiatedAt = "2026-07-15T12:00:00Z";
  Object.assign(ctx.snapshot.fulfillments[0], { displayStatus: "DELIVERED", deliveredAt: null, events: [{ status: "DELIVERED", happenedAt: "2026-07-05T15:00:00Z", message: null, location: null }] });
  expect(draftFacts(ctx).join(" ")).toMatch(/opened this dispute on Jul 15, 2026, 9 days after delivery/);
});
it("doesn't claim where the policies are published", () => {
  for (const reason of ["PRODUCT_UNACCEPTABLE", "SUBSCRIPTION_CANCELLED"] as DisputeReason[]) {
    const ctx = context(reason);
    ctx.snapshot.policies = { refund: "Returns within 30 days.", shipping: null, terms: "Cancel any time." };
    const all = [...draftFacts(ctx), ...Object.values(draftFromTemplate(ctx))].join(" ");
    expect(all).not.toMatch(/linked from checkout|published on the store/);
  }
});
