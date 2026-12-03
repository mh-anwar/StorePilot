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
