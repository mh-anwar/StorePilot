// Domain types shared by the evidence builder, the drafter, the UI and the demo.
// Field names follow the Shopify Admin GraphQL API where one exists.

export const DISPUTE_REASONS = [
  "BANK_CANNOT_PROCESS",
  "CREDIT_NOT_PROCESSED",
  "CUSTOMER_INITIATED",
  "DEBIT_NOT_AUTHORIZED",
  "DUPLICATE",
  "FRAUDULENT",
  "GENERAL",
  "INCORRECT_ACCOUNT_DETAILS",
  "INSUFFICIENT_FUNDS",
  "PRODUCT_NOT_RECEIVED",
  "PRODUCT_UNACCEPTABLE",
  "SUBSCRIPTION_CANCELLED",
  "UNRECOGNIZED",
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const DISPUTE_STATUSES = [
  "NEEDS_RESPONSE",
  "UNDER_REVIEW",
  "CHARGE_REFUNDED",
  "ACCEPTED",
  "WON",
  "LOST",
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];
export type DisputeType = "CHARGEBACK" | "INQUIRY";

/** A dispute as read from the Admin API, normalized. */
export interface RemoteDispute {
  id: string; // gid://shopify/ShopifyPaymentsDispute/…
  evidenceId: string | null;
  type: DisputeType;
  status: DisputeStatus;
  reason: DisputeReason;
  networkReasonCode: string | null;
  amountCents: number;
  currencyCode: string;
  initiatedAt: string; // ISO
  evidenceDueBy: string | null;
  evidenceSentOn: string | null;
  finalizedOn: string | null;
  order: { id: string; name: string } | null;
}

export interface Address {
  name?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  provinceCode?: string | null;
  zip?: string | null;
  country?: string | null;
  countryCode?: string | null;
}

/** Everything we know about the disputed order, gathered once per pack. */
export interface OrderSnapshot {
  orderId: string;
  orderName: string;
  createdAt: string;
  totalCents: number;
  currencyCode: string;
  sourceName: string | null; // web, pos, shopify_draft_order…
  tags: string[];
  customer: {
    id: string | null;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    ordersCount: number;
    totalSpentCents: number;
    createdAt: string | null;
  } | null;
  billingAddress: Address | null;
  shippingAddress: Address | null;
  lineItems: Array<{
    title: string;
    variantTitle: string | null;
    sku: string | null;
    quantity: number;
    unitPriceCents: number;
    requiresShipping: boolean;
    isGiftCard?: boolean;
  }>;
  payment: {
    gateway: string | null;
    cardBrand: string | null;
    last4: string | null;
    avsResultCode: string | null;
    cvvResultCode: string | null;
    browserIp: string | null;
  };
  fulfillments: Array<{
    status: string; // SUCCESS, CANCELLED…
    displayStatus: string | null; // DELIVERED, IN_TRANSIT…
    createdAt: string;
    deliveredAt: string | null;
    trackingCompany: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    estimatedDeliveryAt?: string | null;
    inTransitAt?: string | null;
    /** Carrier scan events, oldest first. Undefined when they couldn't be read. */
    events?: FulfillmentEvent[];
  }>;
  refunds: Array<{ createdAt: string; amountCents: number; note: string | null }>;
  policies: {
    refund: string | null;
    shipping: string | null;
    terms: string | null;
  };

  // Added in the Dec 2026 evidence pass. Optional because packs stored before
  // then don't have them; every reader must treat undefined as "not read".
  /** Order email (can differ from the customer account's email). */
  email?: string | null;
  /** The order note: special instructions from checkout or a note staff added. */
  note?: string | null;
  /** Checkout attributes (gift messages, delivery instructions…). */
  customAttributes?: Array<{ key: string; value: string }>;
  discountCodes?: string[];
  /** True when the order was edited after it was placed (items added/removed). */
  edited?: boolean;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  /** PAID, PARTIALLY_REFUNDED, REFUNDED… */
  financialStatus?: string | null;
  /** The customer's earlier orders, counted. Undefined when it couldn't be read. */
  customerHistory?: CustomerHistory | null;
  /** Shopify's fraud analysis. Undefined when it couldn't be read. */
  risk?: OrderRisk | null;
  /** How the customer reached the store before buying. */
  journey?: CustomerJourney | null;
  /** Returns opened on the order. Undefined when it couldn't be read (needs read_returns). */
  returns?: OrderReturn[];
  /** Comments and events on the order's timeline, oldest first. */
  timeline?: TimelineEntry[];
  /** Parts of the pack Shopify didn't return (missing scope, API change); shown to the merchant. */
  unavailable?: string[];
}

export interface CustomerHistory {
  /** Orders placed before the disputed one. */
  priorOrders: number;
  /** Prior orders that were paid, fulfilled, not cancelled and never disputed. */
  priorGoodOrders: number;
  /** Prior orders that had a dispute of their own. */
  priorDisputed: number;
  /** Prior orders that were refunded in full. */
  priorRefunded: number;
  firstOrderAt: string | null;
  /** How many orders we looked at (the query is capped). */
  sampled: number;
  /**
   * Earlier orders from the year before the disputed one, newest first,
   * compared with it (for Visa Compelling Evidence 3.0). Undefined in packs
   * built before these were read.
   */
  recent?: EarlierOrder[];
}

/** One of the customer's earlier orders, compared with the disputed order. */
export interface EarlierOrder {
  name: string | null;
  createdAt: string;
  /** Paid, fulfilled, not cancelled and never disputed. */
  good: boolean;
  /** Placed from the same IP address. Null when either order has no IP. */
  sameIp: boolean | null;
  /** Shipped to the same street, postal code and country. Null when either has no shipping address. */
  sameShippingAddress: boolean | null;
}

export interface OrderRisk {
  /** ACCEPT, INVESTIGATE, CANCEL, NONE */
  recommendation: string | null;
  /** Highest level across providers: HIGH, MEDIUM, LOW, NONE, PENDING */
  level: string | null;
  facts: Array<{ description: string; sentiment: string | null }>;
}

export interface CustomerVisit {
  occurredAt: string | null;
  source: string | null;
  landingPage: string | null;
  referrerUrl: string | null;
}

export interface CustomerJourney {
  /** 1 for the customer's first order, 2 for the second… */
  customerOrderIndex: number | null;
  daysToConversion: number | null;
  firstVisit: CustomerVisit | null;
  lastVisit: CustomerVisit | null;
}

export interface OrderReturn {
  name: string | null;
  /** REQUESTED, OPEN, CLOSED, DECLINED, CANCELED */
  status: string;
  createdAt: string | null;
  closedAt: string | null;
  totalQuantity: number | null;
}

export interface TimelineEntry {
  createdAt: string;
  /** "comment" is a staff comment on the timeline; "event" is everything else. */
  kind: "comment" | "event";
  message: string;
  /** Set when the comment was typed by staff. */
  author: string | null;
}

export interface FulfillmentEvent {
  /** LABEL_PRINTED, IN_TRANSIT, OUT_FOR_DELIVERY, ATTEMPTED_DELIVERY, DELIVERED, FAILURE… */
  status: string;
  happenedAt: string;
  message: string | null;
  /** "Portland, OR, US" when the carrier reported a location. */
  location: string | null;
}

/** Text evidence we can send through disputeEvidenceUpdate. */
export interface EvidenceFields {
  customerFirstName?: string;
  customerLastName?: string;
  customerEmailAddress?: string;
  shippingAddress?: Address;
  accessActivityLog?: string;
  cancellationPolicyDisclosure?: string;
  cancellationRebuttal?: string;
  refundPolicyDisclosure?: string;
  refundRefusalExplanation?: string;
  uncategorizedText?: string;
}
export type EvidenceTextField = Exclude<keyof EvidenceFields, "shippingAddress">;

export type EvidenceStatus = "strong" | "weak" | "missing";

export interface EvidenceItem {
  key: string; // e.g. "delivery_confirmation"
  label: string; // "Delivery confirmation"
  status: EvidenceStatus;
  detail: string; // human sentence, e.g. "UPS shows delivered on Aug 3"
  weight: number; // contribution to the score when strong
}

export type Recommendation = "FIGHT" | "ACCEPT" | "REVIEW";

export interface Assessment {
  score: number; // 0..100 evidence strength for this reason code
  recommendation: Recommendation;
  reasons: string[]; // why we recommend what we recommend
  checklist: EvidenceItem[];
}

export type DraftSource = "AI" | "TEMPLATE" | "MERCHANT";
