import { describe, expect, it } from "vitest";
import { asReason, asStatus, customerHistory, disputeFromWebhook, normalizeDispute, normalizeOrder, orderRisk, plainText, policiesFromShop, timeline, toCents, type RawOrder, type RawOrderExtras } from "../../app/lib/shopify/normalize";
import { fetchOrderExtras } from "../../app/lib/shopify/api.server";
import { MockShopifyAdmin } from "../../app/lib/demo/mock-admin";
import { demoDisputes, demoOrderExtras, demoOrders, demoShop } from "../../app/lib/demo/fixtures";
import { assess } from "../../app/lib/disputes/evidence";

it.each([["12.5", 1250], ["0.07", 7], ["-3.10", -310], [12.5, 1250], [null, 0], [undefined, 0], ["", 0], [" 12.50 ", 1250]] as const)("converts %s to cents", (input, expected) => expect(toCents(input)).toBe(expected));
it("normalizes reasons and statuses with safe fallbacks", () => {
  expect(asReason("fraudulent")).toBe("FRAUDULENT");
  expect(asStatus("won")).toBe("WON");
  for (const value of [null, undefined, "unknown", ""]) {
    expect(asReason(value)).toBe("GENERAL"); expect(asStatus(value)).toBe("NEEDS_RESPONSE");
  }
});
it("normalizes GraphQL disputes and nullable fields", () => {
  expect(normalizeDispute({ id: "dispute", type: "inquiry", status: "under_review", initiatedAt: "2026-07-10", evidenceDueBy: undefined, evidenceSentOn: null, finalizedOn: null, amount: { amount: "12.50", currencyCode: "CAD" }, reasonDetails: { reason: "fraudulent", networkReasonCode: "10.4" }, order: { id: "order", name: "#1001" }, disputeEvidence: { id: "evidence" } })).toEqual({ id: "dispute", evidenceId: "evidence", type: "INQUIRY", status: "UNDER_REVIEW", reason: "FRAUDULENT", networkReasonCode: "10.4", amountCents: 1250, currencyCode: "CAD", initiatedAt: "2026-07-10", evidenceDueBy: null, evidenceSentOn: null, finalizedOn: null, order: { id: "order", name: "#1001" } });
});
it("builds webhook GIDs and honors supplied GraphQL IDs", () => {
  expect(disputeFromWebhook({ id: 12, order_id: 34, amount: "12.50", type: "inquiry", reason: "fraudulent", status: "won", initiated_at: "2026-07-10" })).toMatchObject({ id: "gid://shopify/ShopifyPaymentsDispute/12", order: { id: "gid://shopify/Order/34", name: "" }, evidenceId: null, amountCents: 1250, type: "INQUIRY", reason: "FRAUDULENT", status: "WON", currencyCode: "USD", initiatedAt: "2026-07-10" });
  expect(disputeFromWebhook({ id: 12, admin_graphql_api_id: "custom" })).toMatchObject({ id: "custom", order: null, type: "CHARGEBACK", amountCents: 0 });
});
function rawOrder(): RawOrder {
  return { id: "order", name: "#1001", createdAt: "2026-07-01", sourceName: null, tags: null, clientIp: "192.0.2.1", totalPriceSet: { shopMoney: { amount: "125.00" } }, customer: { id: "customer", firstName: "Ada", lastName: null, email: null, createdAt: null, numberOfOrders: "4", amountSpent: { amount: "500.00" } }, billingAddress: null, shippingAddress: { address1: "10 King St", countryCodeV2: "CA" }, lineItems: { nodes: [{ title: "Bag", variantTitle: null, sku: "BAG", quantity: 1, requiresShipping: null, originalUnitPriceSet: { shopMoney: { amount: "125.00" } } }] }, transactions: [], fulfillments: [{ status: "SUCCESS", displayStatus: "DELIVERED", createdAt: "2026-07-02", deliveredAt: "2026-07-05", trackingInfo: [{ company: "UPS", number: "FIRST", url: "https://example.com/first" }, { company: "Other", number: "SECOND", url: null }] }], refunds: [{ createdAt: "2026-07-06", note: "Return", totalRefundedSet: { shopMoney: { amount: "25.50" } } }] };
}
it.each(["SALE", "CAPTURE"])("selects successful %s over failed and authorization transactions", kind => {
  const raw = rawOrder();
  raw.transactions = [{ kind: "SALE", status: "FAILURE", gateway: "failed", paymentDetails: null }, { kind: "AUTHORIZATION", status: "SUCCESS", gateway: "auth", paymentDetails: { avsResultCode: "N" } }, { kind, status: "SUCCESS", gateway: "shopify_payments", paymentDetails: { company: "Visa", number: "•••• •••• •••• 4242", avsResultCode: "Y", cvvResultCode: "M" } }];
  const policies = { refund: "Refund policy", shipping: null, terms: null };
  expect(normalizeOrder(raw, policies)).toMatchObject({ totalCents: 12500, currencyCode: "USD", tags: [], customer: { ordersCount: 4, totalSpentCents: 50000 }, shippingAddress: { countryCode: "CA" }, lineItems: [{ unitPriceCents: 12500, requiresShipping: true }], payment: { gateway: "shopify_payments", last4: "4242", avsResultCode: "Y", cvvResultCode: "M" }, fulfillments: [{ trackingCompany: "UPS", trackingNumber: "FIRST", trackingUrl: "https://example.com/first" }], refunds: [{ createdAt: "2026-07-06", amountCents: 2550, note: "Return" }], policies });
});
it("handles orders without transactions or tracking", () => {
  const raw = rawOrder(); raw.fulfillments[0].trackingInfo = []; raw.customer = null;
  expect(normalizeOrder(raw, policiesFromShop(null))).toMatchObject({ customer: null, payment: { last4: null, gateway: null }, fulfillments: [{ trackingNumber: null }] });
});
it("extracts and trims shop policies with null for blank or absent policies", () => {
  expect(policiesFromShop({ name: "Store", email: null, currencyCode: "USD", shopPolicies: [{ type: "REFUND_POLICY", body: " refund " }, { type: "SHIPPING_POLICY", body: "   " }, { type: "TERMS_OF_SERVICE", body: " terms " }] })).toEqual({ refund: "refund", shipping: null, terms: "terms" });
  expect(policiesFromShop(null)).toEqual({ refund: null, shipping: null, terms: null });
});
it("turns HTML policy bodies into plain text for the bank", async () => {
  const { policyText } = await import("../../app/lib/shopify/normalize");
  expect(policyText("<h2>Returns</h2><p>Returns within <strong>30&nbsp;days</strong> &amp; free.<br>Contact us.</p><ul><li>Unused</li><li>Tagged</li></ul>"))
    .toBe("Returns\nReturns within 30 days & free.\nContact us.\n- Unused\n- Tagged");
  expect(policyText("Plain text stays &#39;as is&#39; &#x2014; ok")).toBe("Plain text stays 'as is' — ok");
  expect(policiesFromShop({ name: "S", email: null, currencyCode: "USD", shopPolicies: [{ type: "REFUND_POLICY", body: "<p> </p>" }] }).refund).toBeNull();
});
it("maps the REST webhook spellings of reasons onto the GraphQL enum", () => {
  expect(asReason("subscription_canceled")).toBe("SUBSCRIPTION_CANCELLED");
  expect(asReason("bank_not_process")).toBe("BANK_CANNOT_PROCESS");
  expect(disputeFromWebhook({ id: 1, reason: "subscription_canceled" }).reason).toBe("SUBSCRIPTION_CANCELLED");
});
it.each([["1.235", 124], ["1.234", 123], ["-1.235", -124], ["1000.0", 100000], ["abc", 0], ["1,000.00", 0]] as const)(
  "rounds or rejects odd amount %s",
  (input, expected) => expect(toCents(input)).toBe(expected),
);

// --- optional evidence (Dec 2026) -------------------------------------------

const prior = (id: string, createdAt: string, over: Record<string, unknown> = {}) => ({ id, createdAt, cancelledAt: null, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", disputes: [], ...over });

it("reads the order's own new fields with safe defaults", () => {
  const raw = { ...rawOrder(), email: "ada@example.com", note: "  Leave at side door ", customAttributes: [{ key: "gift", value: " yes " }, { key: "empty", value: " " }], discountCodes: ["WELCOME10"], edited: true, cancelledAt: "2026-07-03", cancelReason: "CUSTOMER", displayFinancialStatus: "PARTIALLY_REFUNDED" };
  raw.lineItems.nodes[0].isGiftCard = true;
  expect(normalizeOrder(raw, policiesFromShop(null))).toMatchObject({ email: "ada@example.com", note: "Leave at side door", customAttributes: [{ key: "gift", value: "yes" }], discountCodes: ["WELCOME10"], edited: true, cancelledAt: "2026-07-03", cancelReason: "CUSTOMER", financialStatus: "PARTIALLY_REFUNDED", lineItems: [{ isGiftCard: true }] });
  const bare = normalizeOrder(rawOrder(), policiesFromShop(null));
  expect(bare).toMatchObject({ note: null, discountCodes: [], edited: false, customAttributes: [] });
  // No extras requested: the optional parts stay undefined (not "empty").
  expect(bare.customerHistory).toBeUndefined();
  expect(bare.unavailable).toBeUndefined();
});

it("counts earlier paid, fulfilled, undisputed orders and nothing after the disputed one", () => {
  const order = { id: "order", createdAt: "2026-07-01T00:00:00Z" };
  const h = customerHistory({ customer: { id: "c", orders: { nodes: [
    prior("order", "2026-07-01T00:00:00Z"),
    prior("later", "2026-07-09T00:00:00Z"),
    prior("good1", "2025-01-05T00:00:00Z"),
    prior("good2", "2025-06-05T00:00:00Z"),
    prior("partial", "2025-08-05T00:00:00Z", { displayFinancialStatus: "PARTIALLY_REFUNDED", displayFulfillmentStatus: "PARTIALLY_FULFILLED" }),
    prior("disputed", "2025-09-05T00:00:00Z", { disputes: [{ id: "d", status: "LOST" }] }),
    prior("cancelled", "2025-10-05T00:00:00Z", { cancelledAt: "2025-10-06T00:00:00Z" }),
    prior("refunded", "2025-11-05T00:00:00Z", { displayFinancialStatus: "REFUNDED" }),
    prior("unfulfilled", "2025-12-05T00:00:00Z", { displayFulfillmentStatus: "UNFULFILLED" }),
  ] } } }, order);
  expect(h).toEqual({ priorOrders: 7, priorGoodOrders: 3, priorDisputed: 1, priorRefunded: 1, firstOrderAt: "2025-01-05T00:00:00Z", sampled: 9 });
  expect(customerHistory(null, order)).toBeNull();
  expect(customerHistory({ customer: null }, order)).toBeNull();
});

it("takes the highest risk level across providers and drops repeated facts", () => {
  expect(orderRisk({ risk: { recommendation: "investigate", assessments: [
    { riskLevel: "LOW", facts: [{ description: "Same IP as earlier orders", sentiment: "positive" }] },
    { riskLevel: "HIGH", facts: [{ description: "Same IP as earlier orders", sentiment: "POSITIVE" }, { description: " Card declined twice ", sentiment: "NEGATIVE" }, { description: " ", sentiment: null }] },
    { riskLevel: "BOGUS", facts: null },
  ] } })).toEqual({ recommendation: "INVESTIGATE", level: "HIGH", facts: [{ description: "Same IP as earlier orders", sentiment: "POSITIVE" }, { description: "Card declined twice", sentiment: "NEGATIVE" }] });
  expect(orderRisk({ risk: { recommendation: "NONE", assessments: [] } })).toEqual({ recommendation: "NONE", level: null, facts: [] });
  expect(orderRisk({ risk: null })).toBeNull();
});

it("turns timeline events into plain text, oldest first, marking staff comments", () => {
  expect(plainText("<p>Hi&nbsp;<b>there</b><br/>&amp; bye</p>")).toBe("Hi there & bye");
  expect(timeline({ events: { nodes: [
    { __typename: "CommentEvent", createdAt: "2026-07-03", message: "<p>ignored</p>", rawMessage: "Customer called", attributeToUser: true },
    { __typename: "BasicEvent", createdAt: "2026-07-01", message: "<a href='x'>Order</a> confirmation sent", attributeToUser: false },
    { __typename: "BasicEvent", createdAt: "2026-07-02", message: "", attributeToUser: false },
  ] } })).toEqual([
    { createdAt: "2026-07-01", kind: "event", message: "Order confirmation sent", author: null },
    { createdAt: "2026-07-03", kind: "comment", message: "Customer called", author: "staff" },
  ]);
});

it("merges carrier scans into fulfillments by id and lists the parts it couldn't read", () => {
  const raw = { ...rawOrder() };
  raw.fulfillments = [{ ...raw.fulfillments[0], id: "f1" }, { ...raw.fulfillments[0], id: null }];
  const extras: RawOrderExtras = {
    history: undefined,
    risk: { risk: null },
    journey: { customerJourneySummary: { customerOrderIndex: 3, daysToConversion: 4, firstVisit: { occurredAt: "2026-06-27", source: "google", landingPage: "/", referrerUrl: null }, lastVisit: null } },
    timeline: { events: { nodes: [] } },
    fulfillmentEvents: { fulfillments: [{ id: "f1", estimatedDeliveryAt: "2026-07-04", inTransitAt: "2026-07-03", events: { nodes: [
      { status: "delivered", happenedAt: "2026-07-05T17:00:00Z", message: " Front door ", city: "Toronto", province: "ON", country: "CA" },
      { status: "IN_TRANSIT", happenedAt: "2026-07-03T04:00:00Z", message: null, city: null, province: null, country: "CA" },
    ] } }] },
    returns: { returns: { nodes: [{ id: "r", name: "#1001-R1", status: "open", totalQuantity: 1, createdAt: "2026-07-06", closedAt: null }] } },
  };
  const s = normalizeOrder(raw, policiesFromShop(null), extras);
  expect(s.fulfillments[0]).toMatchObject({ estimatedDeliveryAt: "2026-07-04", inTransitAt: "2026-07-03", events: [
    { status: "IN_TRANSIT", location: "CA", message: null },
    { status: "DELIVERED", location: "Toronto, ON", message: "Front door" },
  ] });
  expect(s.fulfillments[1].events).toBeUndefined();
  expect(s.customerHistory).toBeUndefined();
  expect(s.risk).toBeNull();
  expect(s.journey).toMatchObject({ customerOrderIndex: 3, daysToConversion: 4, firstVisit: { source: "google" }, lastVisit: null });
  expect(s.returns).toEqual([{ name: "#1001-R1", status: "OPEN", createdAt: "2026-07-06", closedAt: null, totalQuantity: 1 }]);
  expect(s.unavailable).toEqual(["the customer's earlier orders"]);
});

it("reads optional parts in parallel and survives a denied scope", async () => {
  const now = new Date("2026-07-15T00:00:00Z");
  const admin = new MockShopifyAdmin({ now });
  const extras = await fetchOrderExtras(admin, "gid://shopify/Order/5141");
  expect(extras.returns).toBeUndefined(); // read_returns isn't requested, like production
  expect(extras.history?.customer?.orders.nodes.length).toBe(5);
  expect(extras.fulfillmentEvents?.fulfillments[0].events.nodes.at(-1)?.status).toBe("DELIVERED");
  admin.setDeniedExtras([]);
  expect((await fetchOrderExtras(admin, "gid://shopify/Order/5135")).returns?.returns.nodes[0].status).toBe("CLOSED");
  expect(await fetchOrderExtras(admin, "gid://shopify/Order/404")).toMatchObject({ history: null, risk: null });
});

it("gives custom mock orders realistic default extras", async () => {
  const now = new Date("2026-07-15T00:00:00Z");
  const orders = demoOrders(now);
  const admin = new MockShopifyAdmin({ now, orders });
  const extras = await fetchOrderExtras(admin, "gid://shopify/Order/5141");
  const s = normalizeOrder(orders["gid://shopify/Order/5141"], policiesFromShop(demoShop()), extras);
  // Maya has 5 orders on her account: 4 earlier ones are stood in as paid and fulfilled.
  expect(s.customerHistory).toMatchObject({ priorOrders: 4, priorGoodOrders: 4, priorDisputed: 0 });
  expect(s.risk).toEqual({ recommendation: "NONE", level: null, facts: [] });
  expect(s.unavailable).toEqual(["returns"]);
});

describe("demo store evidence", () => {
  const now = new Date("2026-07-15T00:00:00Z");
  const orders = demoOrders(now);
  const extras = demoOrderExtras(now);
  const policies = policiesFromShop(demoShop());
  const packs = Object.fromEntries(demoDisputes(now).map((raw) => {
    const d = normalizeDispute(raw);
    const { returns: _denied, ...readable } = extras[d.order!.id];
    const s = normalizeOrder(orders[d.order!.id], policies, readable);
    return [d.order!.name, { d, s }];
  }));
  it("keeps the demo's headline recommendations", () => {
    expect(assess(packs["#1041"].d, packs["#1041"].s, { now }).recommendation).toBe("FIGHT");
    expect(assess(packs["#1047"].d, packs["#1047"].s, { now, minFightAmountCents: 4000 }).recommendation).toBe("ACCEPT");
    expect(assess(packs["#1044"].d, packs["#1044"].s, { now }).recommendation).toBe("FIGHT");
  });
  it("shows the new evidence on the right disputes", () => {
    const fraud = assess(packs["#1047"].d, packs["#1047"].s, { now });
    expect(fraud.checklist.find((i) => i.key === "risk")).toMatchObject({ status: "missing" });
    expect(fraud.reasons.join(" ")).toMatch(/high risk/);
    const pnr = assess(packs["#1041"].d, packs["#1041"].s, { now });
    expect(pnr.checklist.find((i) => i.key === "delivery")?.detail).toMatch(/in Portland, OR/);
    expect(pnr.checklist.find((i) => i.key === "communication")).toMatchObject({ status: "weak" });
    expect(assess(packs["#1046"].d, packs["#1046"].s, { now }).reasons.join(" ")).toMatch(/edited/);
    expect(packs["#1044"].s.customerHistory).toMatchObject({ priorGoodOrders: 6 });
  });
});
