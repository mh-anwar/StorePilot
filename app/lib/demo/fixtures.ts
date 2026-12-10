// A believable small store with a month of disputes, in the exact shapes the
// Admin GraphQL API returns. Dates are relative to `now` so the demo always
// has deadlines coming up. All people, emails and IPs are fictional
// (example.com, RFC 5737 documentation ranges).

import type { RawDispute, RawOrder, RawOrderExtras, RawShop } from "../shopify/normalize";

export const DEMO_SHOP_DOMAIN = "storepilot-demo.myshopify.com";

export function demoShop(): RawShop {
  return {
    name: "Juniper Trail Outfitters",
    email: "help@junipertrail.example.com",
    currencyCode: "USD",
    // The store ships from Bend, Oregon.
    ianaTimezone: "America/Los_Angeles",
    shopPolicies: [
      {
        type: "REFUND_POLICY",
        body:
          "We accept returns of unused gear within 30 days of delivery. Start a return from your order page or email help@junipertrail.example.com; refunds go back to the original payment method within 5 business days of the return arriving. Items that show trail use, and opened food or coffee, can't be returned.",
      },
      {
        type: "SHIPPING_POLICY",
        body:
          "Orders ship from Bend, Oregon within one business day with tracked UPS or USPS delivery. Tracking is emailed when the label is created. Packages marked delivered by the carrier are the customer's responsibility; contact us within 7 days if something seems wrong and we'll open a carrier claim.",
      },
      {
        type: "TERMS_OF_SERVICE",
        body:
          "Trail Coffee subscriptions renew monthly on the date of the first order. You can skip or cancel any time from your account page up to 3 days before the next renewal; renewals already processed can't be refunded once roasted and shipped. By checking out you agree to these terms.",
      },
    ],
  };
}

const day = 86_400_000;
const iso = (now: Date, days: number, hour = 15) => {
  const d = new Date(now.getTime() + days * day);
  d.setUTCHours(hour, 12, 0, 0);
  return d.toISOString();
};

interface Person {
  first: string;
  last: string;
  email: string;
  orders: number;
  spent: string;
  since: number; // days before now
  address: { address1: string; city: string; province: string; provinceCode: string; zip: string };
}

const PEOPLE: Record<string, Person> = {
  maya: { first: "Maya", last: "Okafor", email: "maya.okafor@example.com", orders: 5, spent: "1124.00", since: 410,
    address: { address1: "2214 NE Alberta St", city: "Portland", province: "Oregon", provinceCode: "OR", zip: "97211" } },
  dev: { first: "Devon", last: "Hale", email: "devon.hale@example.com", orders: 7, spent: "1890.50", since: 720,
    address: { address1: "88 Larkspur Ln", city: "Boulder", province: "Colorado", provinceCode: "CO", zip: "80302" } },
  kim: { first: "Jordan", last: "Kim", email: "j.kim.trails@example.com", orders: 1, spent: "38.00", since: 9,
    address: { address1: "4410 Grand Ave", city: "Chicago", province: "Illinois", provinceCode: "IL", zip: "60651" } },
  ana: { first: "Ana", last: "Ruiz", email: "ana.ruiz@example.com", orders: 2, spent: "512.00", since: 95,
    address: { address1: "19 Calle Del Sol", city: "Santa Fe", province: "New Mexico", provinceCode: "NM", zip: "87501" } },
  sam: { first: "Sam", last: "Whitaker", email: "sam.whitaker@example.com", orders: 3, spent: "219.00", since: 160,
    address: { address1: "702 Pine St", city: "Missoula", province: "Montana", provinceCode: "MT", zip: "59801" } },
  lee: { first: "Riley", last: "Lee", email: "riley.lee@example.com", orders: 9, spent: "468.00", since: 300,
    address: { address1: "51 Harbor View Rd", city: "Burlington", province: "Vermont", provinceCode: "VT", zip: "05401" } },
  noor: { first: "Noor", last: "Haddad", email: "noor.haddad@example.com", orders: 4, spent: "702.00", since: 250,
    address: { address1: "1300 S Lamar Blvd", city: "Austin", province: "Texas", provinceCode: "TX", zip: "78704" } },
  eli: { first: "Eli", last: "Turner", email: "eli.turner@example.com", orders: 2, spent: "389.00", since: 140,
    address: { address1: "9 Orchard Way", city: "Asheville", province: "North Carolina", provinceCode: "NC", zip: "28801" } },
  pat: { first: "Pat", last: "Moreno", email: "pat.moreno@example.com", orders: 6, spent: "980.00", since: 500,
    address: { address1: "300 Cascade Ave", city: "Hood River", province: "Oregon", provinceCode: "OR", zip: "97031" } },
  quinn: { first: "Quinn", last: "Baptiste", email: "quinn.b@example.com", orders: 2, spent: "142.00", since: 60,
    address: { address1: "77 Mill Rd", city: "Duluth", province: "Minnesota", provinceCode: "MN", zip: "55802" } },
};

interface OrderSpec {
  n: number; // order number and id suffix
  person: keyof typeof PEOPLE;
  placed: number; // days relative to now
  items: Array<{ title: string; variant?: string; sku: string; price: string; qty?: number; ship?: boolean }>;
  avs: string | null;
  cvv: string | null;
  card?: string;
  ip: string;
  shipTo?: Partial<Person["address"]> & { name?: string };
  fulfillment?: { shipped: number; delivered?: number | null; carrier: string; number: string; status?: string };
  refund?: { at: number; amount: string; note: string };
  tags?: string[];
  note?: string;
  discountCodes?: string[];
  edited?: boolean;
  // Optional evidence (see demoOrderExtras)
  risk?: { level: "LOW" | "MEDIUM" | "HIGH"; facts: Array<[string, "POSITIVE" | "NEUTRAL" | "NEGATIVE"]> };
  /** Days between the first visit and the order, and where the visitor came from. */
  journey?: { days: number; source: string; referrer?: string };
  /** Staff comments on the order timeline: [days relative to now, text]. */
  comments?: Array<[number, string]>;
  /** Earlier orders by the same customer that were disputed. */
  priorDisputed?: number;
  /** How many of the customer's most recent earlier orders came from this order's IP (Visa CE 3.0). */
  repeatIp?: number;
  returns?: Array<{ status: string; at: number; closed?: number }>;
}

function order(now: Date, s: OrderSpec): RawOrder {
  const p = PEOPLE[s.person];
  const total = s.items.reduce((sum, i) => sum + Number(i.price) * (i.qty ?? 1), 0).toFixed(2);
  const billing = { name: `${p.first} ${p.last}`, ...p.address, address2: null, country: "United States", countryCodeV2: "US" };
  const shipping = s.shipTo ? { ...billing, ...s.shipTo } : billing;
  const trackingUrl = (carrier: string, n: string) =>
    carrier === "UPS" ? `https://www.ups.com/track?tracknum=${n}` : `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
  return {
    id: `gid://shopify/Order/${5100 + s.n}`,
    name: `#${1000 + s.n}`,
    createdAt: iso(now, s.placed, 18),
    sourceName: "web",
    tags: s.tags ?? [],
    clientIp: s.ip,
    email: p.email,
    note: s.note ?? null,
    customAttributes: [],
    discountCodes: s.discountCodes ?? [],
    edited: s.edited ?? false,
    cancelledAt: null,
    cancelReason: null,
    displayFinancialStatus: s.refund
      ? Number(s.refund.amount) >= Number(total)
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED"
      : "PAID",
    totalPriceSet: { shopMoney: { amount: total, currencyCode: "USD" } },
    customer: {
      id: `gid://shopify/Customer/${7700 + s.n}`,
      firstName: p.first,
      lastName: p.last,
      email: p.email,
      createdAt: iso(now, -p.since, 12),
      numberOfOrders: String(p.orders),
      amountSpent: { amount: p.spent, currencyCode: "USD" },
    },
    billingAddress: billing,
    shippingAddress: shipping,
    lineItems: {
      nodes: s.items.map((i) => ({
        title: i.title,
        variantTitle: i.variant ?? null,
        sku: i.sku,
        quantity: i.qty ?? 1,
        requiresShipping: i.ship ?? true,
        isGiftCard: false,
        originalUnitPriceSet: { shopMoney: { amount: i.price } },
      })),
    },
    transactions: [
      {
        kind: "SALE",
        status: "SUCCESS",
        gateway: "shopify_payments",
        paymentDetails: {
          company: s.card ?? "Visa",
          number: "•••• •••• •••• " + String(4000 + s.n * 37).slice(-4),
          avsResultCode: s.avs,
          cvvResultCode: s.cvv,
        },
      },
    ],
    fulfillments: s.fulfillment
      ? [
          {
            id: `gid://shopify/Fulfillment/${8800 + s.n}`,
            status: "SUCCESS",
            displayStatus: s.fulfillment.status ?? (s.fulfillment.delivered != null ? "DELIVERED" : "IN_TRANSIT"),
            createdAt: iso(now, s.fulfillment.shipped, 21),
            deliveredAt: s.fulfillment.delivered != null ? iso(now, s.fulfillment.delivered, 17) : null,
            trackingInfo: s.fulfillment.number
              ? [
                  {
                    company: s.fulfillment.carrier,
                    number: s.fulfillment.number,
                    url: trackingUrl(s.fulfillment.carrier, s.fulfillment.number),
                  },
                ]
              : [],
          },
        ]
      : [],
    refunds: s.refund
      ? [{ createdAt: iso(now, s.refund.at), note: s.refund.note, totalRefundedSet: { shopMoney: { amount: s.refund.amount } } }]
      : [],
  };
}

const LOW_RISK: OrderSpec["risk"] = {
  level: "LOW",
  facts: [["Characteristics of this order are similar to non-fraudulent orders observed in the past", "POSITIVE"]],
};

/** The optional pack parts for one order, as the ORDER_*_QUERY documents return them. */
function orderExtras(now: Date, s: OrderSpec, o: RawOrder): RawOrderExtras {
  const p = PEOPLE[s.person];
  const ship = { ...p.address, ...(s.shipTo ?? {}) };
  const placed = Date.parse(o.createdAt);
  const since = Date.parse(iso(now, -p.since, 12));
  const priorCount = Math.max(0, p.orders - 1);
  const priors = Array.from({ length: priorCount }, (_, i) => {
    // Spread earlier orders evenly between the account's creation and this order.
    const at = new Date(since + ((placed - since) * (i + 0.5)) / (priorCount + 0.5)).toISOString();
    return {
      id: `gid://shopify/Order/${4000 + s.n * 10 + i}`,
      name: `#${3000 + s.n * 10 + i}`,
      createdAt: at,
      // Earlier orders ship to the customer's own address, from another IP
      // unless the spec says the most recent ones came from this order's.
      clientIp: i >= priorCount - (s.repeatIp ?? 0) ? s.ip : `198.18.${s.n}.${i + 1}`,
      shippingAddress: { address1: p.address.address1, zip: p.address.zip, countryCodeV2: "US" },
      cancelledAt: null,
      displayFinancialStatus: "PAID",
      displayFulfillmentStatus: "FULFILLED",
      disputes: i < (s.priorDisputed ?? 0) ? [{ id: `gid://shopify/ShopifyPaymentsDispute/${600 + s.n * 10 + i}`, status: "LOST" }] : [],
    };
  });
  const risk = s.risk ?? LOW_RISK!;
  const recommendation = risk.level === "HIGH" ? "CANCEL" : risk.level === "MEDIUM" ? "INVESTIGATE" : "ACCEPT";
  const visitAt = (days: number) => new Date(placed - days * day - 40 * 60_000).toISOString();
  const f = s.fulfillment;
  const events: Array<{ status: string; happenedAt: string; message: string | null; city: string | null; province: string | null; country: string | null }> = [];
  if (f) {
    events.push({ status: "LABEL_PURCHASED", happenedAt: iso(now, f.shipped, 21), message: "Shipping label created", city: "Bend", province: "OR", country: "US" });
    events.push({ status: "IN_TRANSIT", happenedAt: iso(now, f.shipped + 1, 4), message: "Departed facility", city: "Portland", province: "OR", country: "US" });
    if (f.delivered != null) {
      events.push({ status: "OUT_FOR_DELIVERY", happenedAt: iso(now, f.delivered, 8), message: "Out for delivery", city: ship.city, province: ship.provinceCode, country: "US" });
      events.push({ status: "DELIVERED", happenedAt: iso(now, f.delivered, 17), message: "Delivered, front door", city: ship.city, province: ship.provinceCode, country: "US" });
    }
  }
  const timelineEvents = [
    { __typename: "BasicEvent", createdAt: o.createdAt, message: `Order confirmation email was sent to ${p.first} ${p.last} (${p.email}).`, attributeToUser: false },
    ...(f
      ? [{ __typename: "BasicEvent", createdAt: iso(now, f.shipped, 21), message: `${f.carrier} shipping confirmation email was sent to ${p.email}.`, attributeToUser: false }]
      : []),
    ...(s.edited
      ? [{ __typename: "BasicEvent", createdAt: iso(now, s.placed, 20), message: "Order was edited: 1 item added.", attributeToUser: true }]
      : []),
    ...(s.refund
      ? [{ __typename: "BasicEvent", createdAt: iso(now, s.refund.at), message: `A $${s.refund.amount} USD refund was processed on Visa.`, attributeToUser: true }]
      : []),
    ...(s.comments ?? []).map(([at, text]) => ({
      __typename: "CommentEvent",
      createdAt: iso(now, at, 16),
      message: `<p>${text}</p>`,
      rawMessage: text,
      attributeToUser: true,
    })),
  ];
  return {
    history: { customer: { id: o.customer!.id, orders: { nodes: [{ id: o.id, name: o.name, createdAt: o.createdAt, clientIp: o.clientIp, shippingAddress: { address1: ship.address1, zip: ship.zip, countryCodeV2: "US" }, cancelledAt: null, displayFinancialStatus: o.displayFinancialStatus ?? "PAID", displayFulfillmentStatus: f ? "FULFILLED" : "UNFULFILLED", disputes: [] }, ...priors].reverse() } } },
    risk: {
      risk: {
        recommendation,
        assessments: [{ riskLevel: risk.level, facts: risk.facts.map(([description, sentiment]) => ({ description, sentiment })) }],
      },
    },
    journey: {
      customerJourneySummary: s.journey
        ? {
            customerOrderIndex: p.orders,
            daysToConversion: s.journey.days,
            firstVisit: { occurredAt: visitAt(s.journey.days), source: s.journey.source, landingPage: "https://junipertrail.example.com/", referrerUrl: s.journey.referrer ?? null },
            lastVisit: { occurredAt: visitAt(0), source: "direct", landingPage: "https://junipertrail.example.com/cart", referrerUrl: null },
          }
        : null,
    },
    timeline: { events: { nodes: timelineEvents } },
    fulfillmentEvents: {
      fulfillments: f
        ? [{
            id: `gid://shopify/Fulfillment/${8800 + s.n}`,
            estimatedDeliveryAt: iso(now, f.shipped + 4, 20),
            inTransitAt: iso(now, f.shipped + 1, 4),
            events: { nodes: events },
          }]
        : [],
    },
    returns: {
      returns: {
        nodes: (s.returns ?? []).map((r, i) => ({
          id: `gid://shopify/Return/${9900 + s.n * 10 + i}`,
          name: `#${1000 + s.n}-R${i + 1}`,
          status: r.status,
          totalQuantity: 1,
          createdAt: iso(now, r.at),
          closedAt: r.closed === undefined ? null : iso(now, r.closed),
        })),
      },
    },
  };
}

const SPECS: OrderSpec[] = [
  { n: 41, person: "maya", placed: -26, avs: "Y", cvv: "M", ip: "198.51.100.23",
    items: [{ title: "Ridgeline 45L Pack", variant: "Moss", sku: "RL45-MOS", price: "229.00" }, { title: "Merino Base Layer", variant: "Women's M", sku: "MBL-WM", price: "89.00" }],
    fulfillment: { shipped: -25, delivered: -21, carrier: "UPS", number: "1Z84A9E70392114586" },
    journey: { days: 6, source: "google" },
    comments: [[-20, "Maya emailed the day after delivery asking how to adjust the hip belt. Replied with the fitting guide."]] },
  // Visa 10.4: Devon's last three earlier orders came from the same IP and address (Compelling Evidence 3.0).
  { n: 44, person: "dev", placed: -19, avs: "Y", cvv: "M", ip: "192.0.2.144", repeatIp: 3,
    items: [{ title: "Ultralight Tent 2P", sku: "ULT-2P", price: "449.00" }, { title: "Footprint for Ultralight 2P", sku: "ULT-2P-FP", price: "59.00" }],
    fulfillment: { shipped: -18, delivered: -15, carrier: "UPS", number: "1Z84A9E70392209431" },
    journey: { days: 3, source: "google" } },
  { n: 47, person: "kim", placed: -9, avs: "N", cvv: "N", ip: "203.0.113.77", card: "Mastercard",
    items: [{ title: "Insulated Camp Mug", variant: "Slate", sku: "MUG-SLT", price: "38.00" }],
    shipTo: { name: "J Kim", address1: "1201 Commerce Dr Unit 14", city: "Miami", province: "Florida", provinceCode: "FL", zip: "33166" },
    fulfillment: { shipped: -8, delivered: null, carrier: "USPS", number: "9400111899223197451210", status: "IN_TRANSIT" },
    risk: { level: "HIGH", facts: [
      ["Billing address doesn't match the card's registered address", "NEGATIVE"],
      ["There were 3 payment attempts", "NEGATIVE"],
      ["Shipping address is far from the billing address", "NEGATIVE"],
    ] },
    journey: { days: 0, source: "direct" } },
  { n: 38, person: "ana", placed: -31, avs: "Y", cvv: "M", ip: "198.51.100.61",
    items: [{ title: "Granite Rain Shell", variant: "Women's S / Ember", sku: "GRS-WS-EMB", price: "264.00" }],
    // Shipped with an untracked label: the case rests on the product and the refund policy.
    fulfillment: { shipped: -30, delivered: null, carrier: "USPS", number: "", status: "FULFILLED" },
    comments: [[-24, "Customer emailed asking if the shell runs small. Offered an exchange for size M under the returns policy; no reply."]] },
  { n: 35, person: "sam", placed: -34, avs: "Y", cvv: "M", ip: "192.0.2.18",
    items: [{ title: "Trekking Poles (pair)", sku: "TP-AL", price: "119.00" }],
    fulfillment: { shipped: -33, delivered: -29, carrier: "USPS", number: "9400111899223196602177" },
    refund: { at: -20, amount: "119.00", note: "Returned unused; refunded to card." },
    returns: [{ status: "CLOSED", at: -26, closed: -20 }] },
  { n: 39, person: "lee", placed: -12, avs: "Y", cvv: "M", ip: "198.51.100.9",
    items: [{ title: "Trail Coffee Subscription", variant: "Monthly / Whole bean", sku: "TCS-WB", price: "26.00", ship: true }],
    fulfillment: { shipped: -11, delivered: -8, carrier: "USPS", number: "9400111899223197013345" }, tags: ["subscription"] },
  { n: 43, person: "noor", placed: -16, avs: "Y", cvv: "M", ip: "192.0.2.201",
    items: [{ title: "Packable Down Jacket", variant: "Men's L / Black", sku: "PDJ-ML-BLK", price: "189.00" }],
    fulfillment: { shipped: -15, delivered: -12, carrier: "UPS", number: "1Z84A9E70392180955" },
    journey: { days: 2, source: "google" } },
  { n: 22, person: "eli", placed: -96, avs: "Y", cvv: "M", ip: "198.51.100.140",
    items: [{ title: "Ridgeline 45L Pack", variant: "Rust", sku: "RL45-RST", price: "229.00" }, { title: "Rain Cover 45L", sku: "RC-45", price: "35.00" }],
    fulfillment: { shipped: -95, delivered: -91, carrier: "UPS", number: "1Z84A9E70389915520" } },
  { n: 19, person: "quinn", placed: -104, avs: "A", cvv: "M", ip: "203.0.113.5",
    items: [{ title: "Merino Base Layer", variant: "Men's M", sku: "MBL-MM", price: "89.00" }, { title: "Wool Hiking Socks (3-pack)", sku: "WHS-3", price: "53.00" }],
    shipTo: { name: "Quinn Baptiste", address1: "15 Lakeview Ter", city: "Superior", province: "Wisconsin", provinceCode: "WI", zip: "54880" },
    fulfillment: { shipped: -103, delivered: null, carrier: "USPS", number: "9400111899223188801236", status: "IN_TRANSIT" },
    risk: { level: "MEDIUM", facts: [["Billing postal code doesn't match the card's registered address", "NEGATIVE"]] } },
  { n: 46, person: "pat", placed: -6, avs: "Y", cvv: "M", ip: "192.0.2.90",
    items: [{ title: "Ultralight Tent 2P", sku: "ULT-2P", price: "449.00" }, { title: "Camp Stove Kit", sku: "CSK-1", price: "129.00" }, { title: "Insulated Camp Mug", variant: "Moss", sku: "MUG-MOS", price: "38.00" }, { title: "Headlamp 400", sku: "HL-400", price: "24.00" }],
    fulfillment: { shipped: -5, delivered: -2, carrier: "UPS", number: "1Z84A9E70392330817" },
    edited: true,
    comments: [[-6, "Customer called to add a headlamp after checkout. Edited the order and charged the difference."]] },
];

interface DisputeSpec {
  n: number; // dispute id suffix
  order: number;
  type?: "CHARGEBACK" | "INQUIRY";
  status: string;
  reason: string;
  code: string;
  amount?: string; // defaults to order total
  opened: number;
  due: number | null;
  sent?: number;
  finalized?: number;
}

const DISPUTES: DisputeSpec[] = [
  { n: 901, order: 41, status: "NEEDS_RESPONSE", reason: "PRODUCT_NOT_RECEIVED", code: "13.1", opened: -3, due: 12 },
  { n: 902, order: 44, status: "NEEDS_RESPONSE", reason: "FRAUDULENT", code: "10.4", opened: -5, due: 2 },
  { n: 903, order: 47, status: "NEEDS_RESPONSE", reason: "FRAUDULENT", code: "4837", opened: -2, due: 16 },
  { n: 904, order: 38, status: "NEEDS_RESPONSE", reason: "PRODUCT_UNACCEPTABLE", code: "13.3", opened: -6, due: 9 },
  { n: 905, order: 35, status: "NEEDS_RESPONSE", reason: "CREDIT_NOT_PROCESSED", code: "13.6", opened: -4, due: 14 },
  { n: 906, order: 39, status: "NEEDS_RESPONSE", reason: "SUBSCRIPTION_CANCELLED", code: "13.2", opened: -2, due: 18 },
  { n: 907, order: 43, type: "INQUIRY", status: "NEEDS_RESPONSE", reason: "UNRECOGNIZED", code: "4863", opened: -1, due: 6 },
  { n: 908, order: 46, status: "NEEDS_RESPONSE", reason: "DUPLICATE", code: "12.6.1", amount: "640.00", opened: -1, due: 1 },
  { n: 880, order: 22, status: "WON", reason: "PRODUCT_NOT_RECEIVED", code: "13.1", opened: -70, due: null, sent: -62, finalized: -18 },
  // Lost before StorePilot was installed: nobody answered it before the deadline.
  { n: 876, order: 19, status: "LOST", reason: "FRAUDULENT", code: "4837", opened: -80, due: -59, finalized: -58 },
];

export function demoOrders(now = new Date()): Record<string, RawOrder> {
  const out: Record<string, RawOrder> = {};
  for (const spec of SPECS) {
    const o = order(now, spec);
    out[o.id] = o;
  }
  return out;
}

export function demoOrderExtras(now = new Date()): Record<string, RawOrderExtras> {
  const out: Record<string, RawOrderExtras> = {};
  for (const spec of SPECS) {
    const o = order(now, spec);
    out[o.id] = orderExtras(now, spec, o);
  }
  return out;
}

export function demoDisputes(now = new Date()): RawDispute[] {
  const orders = demoOrders(now);
  return DISPUTES.map((d) => {
    const o = orders[`gid://shopify/Order/${5100 + d.order}`];
    return {
      id: `gid://shopify/ShopifyPaymentsDispute/${d.n}`,
      type: d.type ?? "CHARGEBACK",
      status: d.status,
      initiatedAt: iso(now, d.opened, 9),
      evidenceDueBy: d.due === null ? null : iso(now, d.due, 23),
      evidenceSentOn: d.sent === undefined ? null : iso(now, d.sent, 16),
      finalizedOn: d.finalized === undefined ? null : iso(now, d.finalized, 10),
      amount: { amount: d.amount ?? o.totalPriceSet.shopMoney.amount, currencyCode: "USD" },
      reasonDetails: { reason: d.reason, networkReasonCode: d.code },
      order: { id: o.id, name: o.name },
      disputeEvidence: { id: `gid://shopify/ShopifyPaymentsDisputeEvidence/${d.n}`, submitted: d.sent !== undefined },
    };
  });
}

/** A dispute that "arrives" when the demo visitor clicks "Simulate a new dispute". */
export function incomingDemoDispute(
  now = new Date(),
  seq = 1,
): { dispute: RawDispute; order: RawOrder; extras: RawOrderExtras } {
  const n = 950 + seq;
  const spec: OrderSpec = {
    n: 60 + seq, person: "maya", placed: -14, avs: "Y", cvv: "M", ip: "198.51.100.23",
    items: [{ title: "Packable Down Jacket", variant: "Women's M / Sage", sku: "PDJ-WM-SGE", price: "189.00" }],
    fulfillment: { shipped: -13, delivered: -10, carrier: "UPS", number: `1Z84A9E7039240${String(1000 + seq).slice(-4)}` },
    journey: { days: 1, source: "email" },
  };
  const o = order(now, spec);
  return {
    order: o,
    extras: orderExtras(now, spec, o),
    dispute: {
      id: `gid://shopify/ShopifyPaymentsDispute/${n}`,
      type: "CHARGEBACK",
      status: "NEEDS_RESPONSE",
      initiatedAt: now.toISOString(),
      evidenceDueBy: iso(now, 15, 23),
      evidenceSentOn: null,
      finalizedOn: null,
      amount: { amount: "189.00", currencyCode: "USD" },
      reasonDetails: { reason: "PRODUCT_NOT_RECEIVED", networkReasonCode: "13.1" },
      order: { id: o.id, name: o.name },
      disputeEvidence: { id: `gid://shopify/ShopifyPaymentsDisputeEvidence/${n}`, submitted: false },
    },
  };
}
