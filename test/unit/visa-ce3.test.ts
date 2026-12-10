import { describe, expect, it } from "vitest";
import { MockShopifyAdmin } from "../../app/lib/demo/mock-admin";
import { demoDisputes, demoOrderExtras, demoOrders, demoShop } from "../../app/lib/demo/fixtures";
import { assess, checklistFor, isVisaCardAbsentFraud, visaCe3 } from "../../app/lib/disputes/evidence";
import { fixHint } from "../../app/lib/disputes/fix-hints";
import { draftFromTemplate, visaCe3Paragraph, type DraftContext } from "../../app/lib/disputes/draft/template";
import type { EarlierOrder, OrderSnapshot, RemoteDispute } from "../../app/lib/disputes/types";
import { fetchOrderExtras } from "../../app/lib/shopify/api.server";
import { customerHistory, normalizeDispute, normalizeOrder, policiesFromShop } from "../../app/lib/shopify/normalize";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";

const now = new Date("2026-07-15T00:00:00Z");
// makeDispute opens on 2026-07-10: the window is 2025-07-10 to 2026-03-12.
const earlier = (name: string, createdAt: string, over: Partial<EarlierOrder> = {}): EarlierOrder => ({
  name, createdAt, good: true, sameIp: true, sameShippingAddress: true, ...over,
});
const QUALIFYING = [earlier("#0901", "2026-02-01T12:00:00Z"), earlier("#0802", "2025-10-01T12:00:00Z")];

function pack(recent: EarlierOrder[] | undefined, dispute: Partial<RemoteDispute> = {}, snap: Partial<OrderSnapshot> = {}) {
  const d = makeDispute({ reason: "FRAUDULENT", networkReasonCode: "10.4", ...dispute });
  const s = makeSnapshot({
    customerHistory: { priorOrders: 4, priorGoodOrders: 4, priorDisputed: 0, priorRefunded: 0, firstOrderAt: "2025-02-01T00:00:00Z", sampled: 5, recent },
    ...snap,
  });
  return { d, s };
}
const ce3Item = (d: RemoteDispute, s: OrderSnapshot) => checklistFor(d, s, { now }).find((i) => i.key === "visa_ce3");

describe("Visa Compelling Evidence 3.0 check", () => {
  it("is strong with two undisputed orders 120-365 days back that share IP and address", () => {
    const { d, s } = pack(QUALIFYING);
    const item = ce3Item(d, s)!;
    expect(item).toMatchObject({ status: "strong", weight: 20 });
    expect(item.detail).toBe(
      "2 earlier undisputed orders from 120 to 365 days before this dispute came from the same IP address and shipped to the same address (#0802 on Oct 1, 2025, #0901 on Feb 1, 2026). If they were paid with the same card, Visa's rule moves the liability back to the cardholder's bank.",
    );
    expect(fixHint(item)).toBeNull();
    const without = assess(d, pack(undefined).s, { now }).score;
    expect(assess(d, s, { now }).score).toBeGreaterThan(without);
  });

  it("counts only orders inside the window that were paid, fulfilled, undisputed and match on both", () => {
    const { d, s } = pack([
      earlier("#too-recent", "2026-04-01T12:00:00Z"), // 100 days
      earlier("#too-old", "2025-06-01T12:00:00Z"), // 404 days
      earlier("#disputed", "2025-11-01T12:00:00Z", { good: false }),
      earlier("#ip-only", "2025-12-01T12:00:00Z", { sameShippingAddress: false }),
      earlier("#no-ip", "2026-01-01T12:00:00Z", { sameIp: null }),
      earlier("#ok", "2026-02-01T12:00:00Z"),
    ]);
    const ce3 = visaCe3(d, s)!;
    expect(ce3.qualifying.map((o) => o.name)).toEqual(["#ok"]);
    expect(ce3.partial.map((o) => o.name)).toEqual(["#ip-only", "#no-ip"]);
    expect(ce3.eligible).toBe(false);
    // One qualifying order: shown, but weightless so the score doesn't drop.
    expect(ce3Item(d, s)).toMatchObject({ status: "weak", weight: 0, detail: expect.stringMatching(/One earlier undisputed order .*#ok.*Visa needs two/) });
    expect(assess(d, s, { now }).score).toBe(assess(d, pack(undefined).s, { now }).score);
    expect(fixHint(ce3Item(d, s)!)?.kind).toBe("response");
  });

  it("mentions partial matches and stays out of the way when nothing matches", () => {
    const partial = pack([earlier("#a", "2026-01-01T12:00:00Z", { sameIp: false })]);
    expect(ce3Item(partial.d, partial.s)).toMatchObject({ status: "weak", weight: 0, detail: expect.stringMatching(/^1 earlier undisputed order .* shares the IP address or the shipping address, but not both/) });
    const none = pack([earlier("#a", "2026-01-01T12:00:00Z", { sameIp: false, sameShippingAddress: false })]);
    expect(ce3Item(none.d, none.s)).toBeUndefined();
    expect(ce3Item(pack([]).d, pack([]).s)).toBeUndefined();
  });

  it("is left out of packs built before earlier orders were compared", () => {
    const { d, s } = pack(undefined);
    expect(visaCe3(d, s)).toBeNull();
    expect(ce3Item(d, s)).toBeUndefined();
  });

  it("applies only to Visa card-absent fraud", () => {
    const visa = (code: string | null, dispute: Partial<RemoteDispute> = {}, brand: string | null = "Visa") => {
      const { d, s } = pack(QUALIFYING, { networkReasonCode: code, ...dispute });
      s.payment.cardBrand = brand;
      return isVisaCardAbsentFraud(d, s) && Boolean(ce3Item(d, s));
    };
    expect(visa("10.4")).toBe(true);
    expect(visa("Visa 10.4", { reason: "UNRECOGNIZED" })).toBe(true);
    // No code at all: a fraud claim on a Visa card.
    expect(visa(null)).toBe(true);
    expect(visa(null, {}, "Mastercard")).toBe(false);
    // Non-Visa networks and other Visa codes.
    expect(visa("4837", {}, "Mastercard")).toBe(false);
    expect(visa("F29", {}, "American Express")).toBe(false);
    expect(visa("10.5")).toBe(false);
    expect(visa("unknown-code")).toBe(false);
    // Not a fraud dispute.
    expect(visa("13.1", { reason: "PRODUCT_NOT_RECEIVED" })).toBe(false);
    expect(visa("10.4", { reason: "PRODUCT_NOT_RECEIVED" })).toBe(false);
    expect(visa(null, { reason: "GENERAL" })).toBe(false);
  });
});

describe("Visa CE 3.0 letter paragraph", () => {
  const ctx = (recent: EarlierOrder[] | undefined, dispute: Partial<RemoteDispute> = {}): DraftContext => {
    const { d, s } = pack(recent, dispute);
    return { dispute: d, snapshot: s, assessment: assess(d, s, { now }), shopName: "Canvas Store" };
  };

  it("cites the qualifying orders when the rule is met", () => {
    const c = ctx([...QUALIFYING, earlier("#ip-only", "2025-12-01T12:00:00Z", { sameShippingAddress: false })]);
    const p = visaCe3Paragraph(c)!;
    expect(p).toBe(
      "Visa Compelling Evidence 3.0: the same customer account placed 2 earlier orders with us between 120 and 365 days before this dispute (#0802 on Oct 1, 2025, #0901 on Feb 1, 2026). They were paid, fulfilled and never disputed. Each was placed from the same IP address as this order (192.0.2.1) and shipped to the same address. We ask that this dispute be reviewed under Visa's Compelling Evidence 3.0 rules.",
    );
    const letter = draftFromTemplate(c).uncategorizedText!;
    expect(letter).toContain(p);
    // After the facts, before the request.
    expect(letter.indexOf("Facts:")).toBeLessThan(letter.indexOf(p));
    expect(letter.indexOf(p)).toBeLessThan(letter.indexOf("We ask that the chargeback be reversed"));
  });

  it("says nothing when the rule isn't met, on inquiries, or on other networks", () => {
    for (const c of [
      ctx([QUALIFYING[0]]),
      ctx(undefined),
      ctx(QUALIFYING, { type: "INQUIRY" }),
      ctx(QUALIFYING, { networkReasonCode: "4837" }),
      ctx(QUALIFYING, { reason: "PRODUCT_NOT_RECEIVED", networkReasonCode: "13.1" }),
    ]) {
      expect(visaCe3Paragraph(c)).toBeNull();
      expect(draftFromTemplate(c).uncategorizedText).not.toMatch(/Compelling Evidence/);
    }
  });
});

describe("earlier orders in the pack", () => {
  const node = (id: string, createdAt: string, over: Record<string, unknown> = {}) => ({
    id, name: `#${id}`, createdAt, cancelledAt: null, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", disputes: [],
    clientIp: "192.0.2.1", shippingAddress: { address1: "10 King St", zip: "M5V 1A1", countryCodeV2: "CA" }, ...over,
  });
  const order = { id: "order", createdAt: "2026-07-01T00:00:00Z", clientIp: "192.0.2.1", shippingAddress: { address1: "10 King St.", zip: "m5v1a1", countryCodeV2: "CA" } };

  it("compares the year's earlier orders with the disputed one, newest first, without copying IPs or addresses", () => {
    const h = customerHistory({ customer: { id: "c", orders: { nodes: [
      node("order", "2026-07-01T00:00:00Z"),
      node("later", "2026-07-09T00:00:00Z"),
      node("old", "2025-06-01T00:00:00Z"),
      node("same", "2026-01-01T00:00:00Z"),
      node("other-ip", "2025-12-01T00:00:00Z", { clientIp: "203.0.113.9" }),
      node("pos", "2025-11-01T00:00:00Z", { clientIp: null, shippingAddress: null }),
      node("disputed", "2025-10-01T00:00:00Z", { disputes: [{ id: "d", status: "LOST" }] }),
    ] } } }, order)!;
    expect(h.recent).toEqual([
      { name: "#same", createdAt: "2026-01-01T00:00:00Z", good: true, sameIp: true, sameShippingAddress: true },
      { name: "#other-ip", createdAt: "2025-12-01T00:00:00Z", good: true, sameIp: false, sameShippingAddress: true },
      { name: "#pos", createdAt: "2025-11-01T00:00:00Z", good: true, sameIp: null, sameShippingAddress: null },
      { name: "#disputed", createdAt: "2025-10-01T00:00:00Z", good: false, sameIp: true, sameShippingAddress: true },
    ]);
    expect(JSON.stringify(h)).not.toContain("203.0.113.9");
  });

  it("leaves the comparison out when the history was read without IPs and addresses", () => {
    const h = customerHistory({ customer: { id: "c", orders: { nodes: [{ id: "a", createdAt: "2026-01-01T00:00:00Z", cancelledAt: null, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", disputes: [] }] } } }, order)!;
    expect(h.recent).toBeUndefined();
    expect(h.priorGoodOrders).toBe(1);
  });
});

it("demo dispute #1044 (Visa 10.4) qualifies; the demo's Mastercard fraud claims don't", async () => {
  const admin = new MockShopifyAdmin({ now });
  const orders = demoOrders(now);
  const extras = demoOrderExtras(now);
  const policies = policiesFromShop(demoShop());
  const packs = Object.fromEntries(
    demoDisputes(now).map((raw) => {
      const d = normalizeDispute(raw);
      const { returns: _denied, ...readable } = extras[d.order!.id];
      return [d.order!.name, { d, s: normalizeOrder(orders[d.order!.id], policies, readable) }];
    }),
  );
  const fraud = packs["#1044"];
  expect(fraud.d.networkReasonCode).toBe("10.4");
  expect(visaCe3(fraud.d, fraud.s)).toMatchObject({ eligible: true });
  expect(visaCe3(fraud.d, fraud.s)!.qualifying).toHaveLength(3);
  expect(assess(fraud.d, fraud.s, { now }).checklist.find((i) => i.key === "visa_ce3")?.status).toBe("strong");
  expect(visaCe3(packs["#1047"].d, packs["#1047"].s)).toBeNull();
  // The mock Admin API serves the same history the fixtures build.
  const read = await fetchOrderExtras(admin, fraud.s.orderId);
  expect(normalizeOrder(orders[fraud.s.orderId], policies, read).customerHistory?.recent?.filter((o) => o.sameIp && o.sameShippingAddress)).toHaveLength(3);
});
