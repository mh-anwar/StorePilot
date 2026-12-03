import { describe, expect, it } from "vitest";
import { assess, avsMatch, checklistFor, cvvMatch, sameAddress, scoreChecklist } from "../../app/lib/disputes/evidence";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";
import type { DisputeReason, EvidenceItem } from "../../app/lib/disputes/types";

const now = new Date("2026-07-15T00:00:00Z");
describe("verification codes", () => {
  it.each<[string | null | undefined, string]>([
    ...["Y", "X", "D", "F", "M", " y "].map((c): [string, string] => [c, "full"]),
    ...["A", "B", "P", "W", "Z"].map((c): [string, string] => [c, "partial"]),
    ...["N", "C"].map((c): [string, string] => [c, "none"]),
    [null, "unknown"], [undefined, "unknown"], ["?", "unknown"],
  ])("AVS %s -> %s", (code, result) => expect(avsMatch(code)).toBe(result));
  it.each([["M", "match"], [" m ", "match"], ["N", "no_match"], [null, "unknown"], [undefined, "unknown"], ["P", "unknown"]])("CVV %s -> %s", (code, result) => expect(cvvMatch(code)).toBe(result));
});
it("compares normalized street, postal code and country", () => {
  const a = makeSnapshot().billingAddress!;
  expect(sameAddress(a, { ...a, address1: "10 KING STREET.", zip: "m5v1a1", countryCode: "ca" })).toBe(true);
  for (const b of [null, {}, { ...a, address1: "11 King Street" }, { ...a, zip: "other" }, { ...a, countryCode: "US" }]) expect(sameAddress(a, b)).toBe(false);
  expect(sameAddress(null, a)).toBe(false);
});
it.each<[DisputeReason, string[]]>([
  ["PRODUCT_NOT_RECEIVED", ["delivery", "tracking", "address_match", "history", "shipping_policy"]],
  ["FRAUDULENT", ["avs", "cvv", "delivery", "address_match", "history", "ip"]],
  ["PRODUCT_UNACCEPTABLE", ["refund_policy", "product", "delivery", "history", "tracking"]],
  ["CREDIT_NOT_PROCESSED", ["refund", "refund_policy", "delivery"]],
  ["SUBSCRIPTION_CANCELLED", ["terms", "refund_policy", "history", "delivery"]],
  ["DUPLICATE", ["product", "delivery", "refund", "history"]],
  ["GENERAL", ["delivery", "avs", "cvv", "history", "refund_policy", "product"]],
])("selects checklist for %s", (reason, keys) => expect(checklistFor(makeDispute({ reason }), makeSnapshot()).map(i => i.key)).toEqual(keys));
it("fights delivered orders", () => {
  expect(assess(makeDispute(), makeSnapshot(), { now }).recommendation).toBe("FIGHT");
});
it("accepts an unfulfilled PRODUCT_NOT_RECEIVED order", () => {
  const result = assess(makeDispute(), makeSnapshot({ fulfillments: [] }), { now });
  expect(result.recommendation).toBe("ACCEPT");
  expect(result.reasons[0]).toMatch(/never fulfilled/);
});
it("still treats an unfulfilled inquiry as worth answering", () => {
  expect(assess(makeDispute({ type: "INQUIRY" }), makeSnapshot({ fulfillments: [] }), { now }).recommendation).toBe("REVIEW");
});
it("accepts fraud with failed checks and a new customer", () => {
  const s = makeSnapshot();
  s.payment.avsResultCode = "N"; s.payment.cvvResultCode = "N"; s.customer!.ordersCount = 1;
  expect(assess(makeDispute({ reason: "FRAUDULENT" }), s, { now }).recommendation).toBe("ACCEPT");
});
it("fights an already fully refunded credit dispute", () => {
  const result = assess(makeDispute({ reason: "CREDIT_NOT_PROCESSED" }), makeSnapshot({ refunds: [{ amountCents: 12500, createdAt: "2026-07-08", note: null }] }), { now });
  expect(result.recommendation).toBe("FIGHT");
  expect(result.reasons.join(" ")).toContain("already refunded");
  expect(result.checklist.find(i => i.key === "refund")?.status).toBe("strong");
});
it("downgrades mixed evidence below the minimum; inquiries remain REVIEW", () => {
  const d = makeDispute({ reason: "CREDIT_NOT_PROCESSED" });
  const s = makeSnapshot();
  expect(assess(d, s, { now }).recommendation).toBe("REVIEW");
  expect(assess(d, s, { now, minFightAmountCents: 20000 }).recommendation).toBe("ACCEPT");
  expect(assess({ ...d, type: "INQUIRY" }, s, { now, minFightAmountCents: 20000 }).recommendation).toBe("REVIEW");
  expect(assess(makeDispute({ type: "INQUIRY" }), makeSnapshot({ fulfillments: [] }), { now }).recommendation).toBe("REVIEW");
});
it("uses the supplied clock for past-due evidence", () => {
  const d = makeDispute();
  expect(assess(d, makeSnapshot(), { now }).reasons.join(" ")).not.toContain("deadline has passed");
  expect(assess(d, makeSnapshot(), { now: new Date("2026-08-01") }).reasons.join(" ")).toContain("deadline has passed");
});
it("scores weak evidence at 40 percent of its weight and rounds", () => {
  const items = ([['strong', 20], ['weak', 30], ['missing', 50]] as const).map(([status, weight]) => ({ key: status, label: status, detail: "", status, weight })) satisfies EvidenceItem[];
  expect(scoreChecklist(items)).toBe(32);
  expect(scoreChecklist([items[1]])).toBe(40);
  expect(scoreChecklist([])).toBe(0);
  expect(scoreChecklist([{ ...items[0], weight: 1 }, { ...items[2], weight: 2 }])).toBe(33);
});

// --- edge cases (bugs-evidence) ---
type Fulfillment = ReturnType<typeof makeSnapshot>["fulfillments"][number];
const shipment = (o: Partial<Fulfillment> = {}): Fulfillment => ({ status: "SUCCESS", displayStatus: "IN_TRANSIT", createdAt: "2026-07-02T12:00:00Z", deliveredAt: null, trackingCompany: "UPS", trackingNumber: "1ZNEXT", trackingUrl: null, ...o });
const item = (r: ReturnType<typeof assess>, key: string) => r.checklist.find(i => i.key === key)!;
it("does not present the ship date as a delivery date", () => {
  const s = makeSnapshot({ fulfillments: [shipment({ displayStatus: "DELIVERED" })] });
  const delivery = item(assess(makeDispute(), s, { now }), "delivery");
  expect(delivery.status).toBe("strong");
  expect(delivery.detail).toBe("UPS shows the order delivered.");
});
it("treats one delivered and one undelivered shipment as partial delivery", () => {
  const s = makeSnapshot();
  s.fulfillments.push(shipment());
  const delivery = item(assess(makeDispute(), s, { now }), "delivery");
  expect(delivery.status).toBe("weak");
  expect(delivery.detail).toContain("1 of 2 shipments");
  // a cancelled extra shipment doesn't count against it
  s.fulfillments[1].status = "CANCELLED";
  expect(item(assess(makeDispute(), s, { now }), "delivery").status).toBe("strong");
});
it("ignores tracking numbers on cancelled fulfillments", () => {
  const s = makeSnapshot({ fulfillments: [shipment({ status: "CANCELLED" })] });
  expect(item(assess(makeDispute(), s, { now }), "tracking").status).toBe("missing");
});
it("a full refund is a clear win for any reason, even under the minimum amount", () => {
  const refunds = [{ amountCents: 12500, createdAt: "2026-07-08", note: null }];
  // CREDIT_NOT_PROCESSED without a refund policy scores 65: FIGHT, but under 80
  const cnp = assess(makeDispute({ reason: "CREDIT_NOT_PROCESSED" }), makeSnapshot({ refunds, policies: { refund: null, shipping: null, terms: null } }), { now, minFightAmountCents: 50000 });
  expect(cnp.recommendation).toBe("FIGHT");
  const pnr = assess(makeDispute(), makeSnapshot({ refunds, fulfillments: [] }), { now });
  expect(pnr.recommendation).toBe("FIGHT");
  expect(pnr.reasons[0]).toContain("already refunded $125.00");
  // a partial refund is not
  const partial = assess(makeDispute(), makeSnapshot({ refunds: [{ ...refunds[0], amountCents: 2000 }], fulfillments: [] }), { now });
  expect(partial.recommendation).toBe("ACCEPT");
});
it("doesn't compare refunds or the minimum across currencies", () => {
  const d = makeDispute({ reason: "CREDIT_NOT_PROCESSED", currencyCode: "EUR" });
  const s = makeSnapshot({ refunds: [{ amountCents: 12500, createdAt: "2026-07-08", note: null }], currencyCode: "USD" });
  expect(item(assess(d, s, { now }), "refund").status).toBe("weak");
  const mixed = makeDispute({ reason: "CREDIT_NOT_PROCESSED" });
  expect(assess(mixed, makeSnapshot(), { now, minFightAmountCents: 20000, shopCurrencyCode: "USD" }).recommendation).toBe("ACCEPT");
  expect(assess({ ...mixed, currencyCode: "JPY", amountCents: 1250000 }, makeSnapshot({ currencyCode: "JPY" }), { now, minFightAmountCents: 20000, shopCurrencyCode: "USD" }).recommendation).toBe("REVIEW");
});
it("formats zero-decimal currencies from Shopify's x100 amounts", () => {
  const r = assess(makeDispute({ reason: "CREDIT_NOT_PROCESSED", currencyCode: "JPY", amountCents: 1250000 }), makeSnapshot({ currencyCode: "JPY" }), { now, minFightAmountCents: 2000000, shopCurrencyCode: "JPY" });
  expect(r.recommendation).toBe("ACCEPT");
  expect(r.reasons.join(" ")).toContain("¥12,500");
  expect(r.reasons.join(" ")).toContain("¥20,000");
});
it("describes AVS codes the issuer couldn't check, and normalizes code case", () => {
  const avs = (code: string | null) => { const s = makeSnapshot(); s.payment.avsResultCode = code; return item(assess(makeDispute({ reason: "FRAUDULENT" }), s, { now }), "avs"); };
  expect(avs("U")).toMatchObject({ status: "missing", detail: "The card issuer did not verify the address (AVS U)." });
  expect(avs(null).detail).toBe("No AVS result on the payment.");
  expect(avs("  ").detail).toBe("No AVS result on the payment.");
  expect(avs(" z ")).toMatchObject({ status: "weak", detail: expect.stringContaining("(AVS Z)") });
});
it("formats bad or missing dates as unknown instead of Invalid Date", async () => {
  const { formatDate } = await import("../../app/lib/disputes/evidence");
  expect(formatDate("not a date")).toBe("unknown date");
  expect(formatDate(null)).toBe("unknown date");
  expect(formatDate("2026-07-05T23:30:00Z")).toBe("Jul 5, 2026");
});

// --- optional evidence (Dec 2026) -------------------------------------------
describe("delivery details", () => {
  const scan = (status: string, happenedAt: string, location: string | null = null) => ({ status, happenedAt, message: null, location });
  it("names the delivered scan's date and place", () => {
    const s = makeSnapshot();
    s.fulfillments[0].events = [scan("IN_TRANSIT", "2026-07-03T12:00:00Z"), scan("DELIVERED", "2026-07-06T17:00:00Z", "Toronto, ON")];
    expect(checklistFor(makeDispute(), s, { now })[0]).toMatchObject({ key: "delivery", status: "strong", detail: "UPS shows the order delivered on Jul 6, 2026 in Toronto, ON." });
  });
  it("reports an attempted delivery or a passed estimate as weak", () => {
    const s = makeSnapshot();
    Object.assign(s.fulfillments[0], { displayStatus: "IN_TRANSIT", deliveredAt: null, events: [scan("ATTEMPTED_DELIVERY", "2026-07-05T12:00:00Z", "Toronto, ON")] });
    expect(checklistFor(makeDispute(), s, { now })[0]).toMatchObject({ status: "weak", detail: expect.stringMatching(/attempted delivery on Jul 5, 2026 in Toronto/) });
    Object.assign(s.fulfillments[0], { events: [], estimatedDeliveryAt: "2026-07-08T12:00:00Z" });
    expect(checklistFor(makeDispute(), s, { now })[0].detail).toMatch(/expected by Jul 8, 2026/);
    expect(checklistFor(makeDispute(), s, { now: new Date("2026-07-07") })[0].detail).not.toMatch(/expected/);
  });
});

it("judges a digital order by fulfillment, not tracking", () => {
  const s = makeSnapshot({ lineItems: [{ title: "E-book", variantTitle: null, sku: "EBK", quantity: 1, unitPriceCents: 12500, requiresShipping: false }] });
  const items = checklistFor(makeDispute(), s, { now });
  expect(items.map((i) => i.key)).toEqual(["digital_delivery", "ip", "history", "terms", "refund_policy"]);
  expect(items[0]).toMatchObject({ status: "strong", detail: expect.stringMatching(/fulfilled on Jul 2, 2026/) });
  expect(checklistFor(makeDispute(), { ...s, fulfillments: [] }, { now })[0].status).toBe("weak");
  // Not "never shipped": there was nothing to ship.
  expect(assess(makeDispute(), { ...s, fulfillments: [] }, { now }).reasons[0]).not.toMatch(/never fulfilled/);
  expect(checklistFor(makeDispute({ reason: "FRAUDULENT" }), s, { now }).map((i) => i.key)).toContain("digital_delivery");
});

describe("customer history", () => {
  const history = (over = {}) => ({ priorOrders: 3, priorGoodOrders: 3, priorDisputed: 0, priorRefunded: 0, firstOrderAt: "2025-02-01T00:00:00Z", sampled: 4, ...over });
  const item = (s: ReturnType<typeof makeSnapshot>) => checklistFor(makeDispute({ reason: "FRAUDULENT" }), s, { now }).find((i) => i.key === "history")!;
  it("prefers counted good orders and states the account age", () => {
    expect(item(makeSnapshot({ customerHistory: history() }))).toMatchObject({ status: "strong", detail: "3 earlier paid and fulfilled orders with no disputes, the first on Feb 1, 2025, account 18 months old." });
  });
  it("treats earlier disputes and unpaid orders as weak", () => {
    expect(item(makeSnapshot({ customerHistory: history({ priorDisputed: 1 }) }))).toMatchObject({ status: "weak", detail: expect.stringMatching(/1 of them was disputed/) });
    expect(item(makeSnapshot({ customerHistory: history({ priorGoodOrders: 0, priorOrders: 2 }) }))).toMatchObject({ status: "weak", detail: expect.stringMatching(/none both paid and fulfilled/) });
    expect(item(makeSnapshot({ customerHistory: history({ priorGoodOrders: 1 }) })).status).toBe("weak");
  });
  it("gives an old account with a first order partial credit", () => {
    const none = history({ priorOrders: 0, priorGoodOrders: 0, firstOrderAt: null });
    expect(item(makeSnapshot({ customerHistory: none }))).toMatchObject({ status: "weak", detail: expect.stringMatching(/First order, from an account opened 18 months earlier/) });
    const fresh = makeSnapshot({ customerHistory: none });
    fresh.customer!.createdAt = "2026-06-28T12:00:00Z";
    expect(item(fresh).status).toBe("missing");
  });
  it("falls back to the account's order count for older packs", () => {
    expect(item(makeSnapshot())).toMatchObject({ status: "strong", detail: expect.stringMatching(/3 earlier orders/) });
  });
});

describe("shopify risk", () => {
  const risk = (level: string | null, recommendation: string | null, facts: Array<{ description: string; sentiment: string | null }> = []) => ({ level, recommendation, facts });
  const fraud = makeDispute({ reason: "FRAUDULENT" });
  it("adds a risk item only for fraud-type reasons with a real rating", () => {
    expect(checklistFor(fraud, makeSnapshot({ risk: risk("LOW", "ACCEPT") }), { now }).at(-1)).toMatchObject({ key: "risk", status: "strong" });
    expect(checklistFor(fraud, makeSnapshot({ risk: risk("MEDIUM", "INVESTIGATE") }), { now }).at(-1)?.status).toBe("weak");
    expect(checklistFor(fraud, makeSnapshot({ risk: risk(null, "NONE") }), { now }).map((i) => i.key)).not.toContain("risk");
    expect(checklistFor(makeDispute(), makeSnapshot({ risk: risk("LOW", "ACCEPT") }), { now }).map((i) => i.key)).not.toContain("risk");
  });
  it("flags a high-risk order and lowers the score", () => {
    const s = makeSnapshot({ risk: risk("HIGH", "CANCEL", [{ description: "3 payment attempts", sentiment: "NEGATIVE" }]) });
    const result = assess(fraud, s, { now });
    expect(result.checklist.at(-1)).toMatchObject({ status: "missing", detail: expect.stringMatching(/high risk.*3 payment attempts/) });
    expect(result.reasons.join(" ")).toMatch(/rated this order high risk/);
    expect(result.score).toBeLessThan(assess(fraud, makeSnapshot(), { now }).score);
  });
});

describe("returns", () => {
  const ret = (status: string, over = {}) => ({ name: "#1001-R1", status, createdAt: "2026-07-06", closedAt: null, totalQuantity: 1, ...over });
  const unacceptable = makeDispute({ reason: "PRODUCT_UNACCEPTABLE" });
  const item = (d: ReturnType<typeof makeDispute>, s: ReturnType<typeof makeSnapshot>) => checklistFor(d, s, { now }).find((i) => i.key === "returns");
  it("only scores returns when the pack could read them", () => {
    expect(item(unacceptable, makeSnapshot())).toBeUndefined();
    expect(item(makeDispute(), makeSnapshot({ returns: [] }))).toBeUndefined();
  });
  it("credits a customer who never started a return", () => {
    expect(item(unacceptable, makeSnapshot({ returns: [] }))).toMatchObject({ status: "strong", detail: expect.stringMatching(/never started a return/) });
    expect(item(makeDispute({ reason: "CREDIT_NOT_PROCESSED" }), makeSnapshot({ returns: [] }))?.detail).toMatch(/no credit was due/);
  });
  it("flags an open return and credits a refunded one", () => {
    expect(item(unacceptable, makeSnapshot({ returns: [ret("REQUESTED")] }))).toMatchObject({ status: "missing", detail: expect.stringMatching(/waiting for your approval/) });
    const refunds = [{ createdAt: "2026-07-08", amountCents: 12500, note: null }];
    expect(item(unacceptable, makeSnapshot({ returns: [ret("CLOSED", { closedAt: "2026-07-08" })], refunds }))).toMatchObject({ status: "strong", detail: expect.stringMatching(/received and refunded on Jul 8, 2026/) });
    expect(item(unacceptable, makeSnapshot({ returns: [ret("CLOSED")] }))?.status).toBe("weak");
    expect(item(unacceptable, makeSnapshot({ returns: [ret("DECLINED")] }))?.status).toBe("weak");
    expect(assess(makeDispute(), makeSnapshot({ returns: [ret("OPEN")] }), { now }).reasons.join(" ")).toMatch(/return on this order is still open/);
  });
});

describe("customer communication", () => {
  const comment = { createdAt: "2026-07-06T12:00:00Z", kind: "comment" as const, message: "Customer called", author: "staff" };
  it("counts the merchant's notes as strong and raises the score", () => {
    const d = makeDispute({ reason: "CREDIT_NOT_PROCESSED" });
    const without = assess(d, makeSnapshot(), { now });
    const withNotes = assess(d, makeSnapshot(), { now, merchantNotes: "Customer emailed on Jul 6 confirming they kept the item." });
    expect(withNotes.checklist.at(-1)).toMatchObject({ key: "communication", status: "strong" });
    // Saved notes reach the letter only when it's drafted again.
    expect(withNotes.checklist.at(-1)?.detail).toMatch(/next time you draft it/);
    expect(withNotes.score).toBeGreaterThan(without.score);
    expect(without.checklist.map((i) => i.key)).not.toContain("communication");
    expect(assess(d, makeSnapshot(), { now, merchantNotes: "   " }).checklist.map((i) => i.key)).not.toContain("communication");
  });
  it("treats staff timeline comments as weak and asks for the emails", () => {
    const item = checklistFor(makeDispute(), makeSnapshot({ timeline: [comment, { ...comment, kind: "event", author: null }] }), { now }).at(-1);
    expect(item).toMatchObject({ key: "communication", status: "weak", detail: expect.stringMatching(/^1 staff comment on the order timeline/) });
  });
});

it("explains shipping vs billing differences", () => {
  const s = makeSnapshot();
  s.shippingAddress = { ...s.shippingAddress!, address1: "22 Queen St" };
  expect(checklistFor(makeDispute(), s, { now }).find((i) => i.key === "address_match")?.detail).toBe("Shipped to a different street in the billing postal code, to the cardholder's name.");
  s.shippingAddress = { ...s.shippingAddress!, zip: "H2X 1Y4", name: "Someone Else" };
  expect(checklistFor(makeDispute(), s, { now }).find((i) => i.key === "address_match")?.detail).toBe("Shipping address differs from the billing address.");
  expect(checklistFor(makeDispute(), { ...s, billingAddress: null }, { now }).find((i) => i.key === "address_match")?.detail).toMatch(/missing a shipping or billing address/);
});

it("mentions cancellations and edited orders where they matter", () => {
  expect(assess(makeDispute(), makeSnapshot({ cancelledAt: "2026-07-02T00:00:00Z" }), { now }).reasons.join(" ")).toMatch(/cancelled on Jul 2, 2026 with no refund/);
  expect(assess(makeDispute({ reason: "DUPLICATE" }), makeSnapshot({ edited: true }), { now }).reasons.join(" ")).toMatch(/edited after it was placed/);
  expect(assess(makeDispute(), makeSnapshot({ edited: true }), { now }).reasons.join(" ")).not.toMatch(/edited/);
});

it("scores a pack built before the new fields exactly as before", () => {
  // makeSnapshot has none of the optional parts: same keys as the per-reason table above.
  expect(assess(makeDispute(), makeSnapshot(), { now }).checklist).toHaveLength(5);
});
