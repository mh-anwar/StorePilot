// Turns Admin API responses (and REST-shaped webhook payloads) into the
// domain types in ../disputes/types. Pure functions: no I/O, easy to test.

import {
  DISPUTE_REASONS,
  DISPUTE_STATUSES,
  type Address,
  type CustomerHistory,
  type CustomerJourney,
  type CustomerVisit,
  type EarlierOrder,
  type DisputeReason,
  type FulfillmentEvent,
  type OrderReturn,
  type OrderRisk,
  type TimelineEntry,
  type DisputeStatus,
  type OrderSnapshot,
  type RemoteDispute,
} from "../disputes/types";
import { sameAddress } from "../disputes/evidence";

type Maybe<T> = T | null | undefined;

export interface RawMoney {
  amount: string;
  currencyCode?: string;
}

export interface RawDispute {
  id: string;
  type: string;
  status: string;
  initiatedAt: string;
  evidenceDueBy: Maybe<string>;
  evidenceSentOn: Maybe<string>;
  finalizedOn: Maybe<string>;
  amount: RawMoney;
  reasonDetails: { reason: string; networkReasonCode: Maybe<string> };
  order: Maybe<{ id: string; name: string }>;
  disputeEvidence: Maybe<{ id: string; submitted?: boolean }>;
}

interface RawAddress {
  name?: Maybe<string>;
  address1?: Maybe<string>;
  address2?: Maybe<string>;
  city?: Maybe<string>;
  province?: Maybe<string>;
  provinceCode?: Maybe<string>;
  zip?: Maybe<string>;
  country?: Maybe<string>;
  countryCodeV2?: Maybe<string>;
}

export interface RawOrder {
  id: string;
  name: string;
  createdAt: string;
  sourceName: Maybe<string>;
  tags: Maybe<string[]>;
  clientIp: Maybe<string>;
  // Optional in the type so older fixtures still compile; the API always returns them.
  email?: Maybe<string>;
  note?: Maybe<string>;
  customAttributes?: Maybe<Array<{ key: string; value: Maybe<string> }>>;
  discountCodes?: Maybe<string[]>;
  edited?: Maybe<boolean>;
  cancelledAt?: Maybe<string>;
  cancelReason?: Maybe<string>;
  displayFinancialStatus?: Maybe<string>;
  totalPriceSet: { shopMoney: RawMoney };
  customer: Maybe<{
    id: string;
    firstName: Maybe<string>;
    lastName: Maybe<string>;
    email: Maybe<string>;
    createdAt: Maybe<string>;
    numberOfOrders: Maybe<string | number>;
    amountSpent: Maybe<RawMoney>;
  }>;
  billingAddress: Maybe<RawAddress>;
  shippingAddress: Maybe<RawAddress>;
  lineItems: {
    nodes: Array<{
      title: string;
      variantTitle: Maybe<string>;
      sku: Maybe<string>;
      quantity: number;
      requiresShipping: Maybe<boolean>;
      isGiftCard?: Maybe<boolean>;
      originalUnitPriceSet: Maybe<{ shopMoney: RawMoney }>;
    }>;
  };
  transactions: Array<{
    kind: string;
    status: string;
    gateway: Maybe<string>;
    paymentDetails: Maybe<{
      company?: Maybe<string>;
      number?: Maybe<string>;
      avsResultCode?: Maybe<string>;
      cvvResultCode?: Maybe<string>;
    }>;
  }>;
  fulfillments: Array<{
    id?: Maybe<string>;
    status: string;
    displayStatus: Maybe<string>;
    createdAt: string;
    deliveredAt: Maybe<string>;
    trackingInfo: Array<{ company: Maybe<string>; number: Maybe<string>; url: Maybe<string> }>;
  }>;
  refunds: Array<{
    createdAt: string;
    note: Maybe<string>;
    totalRefundedSet: { shopMoney: RawMoney };
  }>;
}

// --- optional evidence (see ORDER_*_QUERY in ./queries) ----------------------

export interface RawOrderHistory {
  customer: Maybe<{
    id: string;
    orders: {
      nodes: Array<{
        id: string;
        name?: Maybe<string>;
        createdAt: string;
        clientIp?: Maybe<string>;
        shippingAddress?: Maybe<RawAddress>;
        cancelledAt: Maybe<string>;
        displayFinancialStatus: Maybe<string>;
        displayFulfillmentStatus: Maybe<string>;
        disputes: Maybe<Array<{ id: string; status: Maybe<string> }>>;
      }>;
    };
  }>;
}

type RawOrderHistoryNode = NonNullable<RawOrderHistory["customer"]>["orders"]["nodes"][number];

export interface RawOrderRisk {
  risk: Maybe<{
    recommendation: Maybe<string>;
    assessments: Array<{
      riskLevel: Maybe<string>;
      facts: Maybe<Array<{ description: string; sentiment: Maybe<string> }>>;
    }>;
  }>;
}

interface RawVisit {
  occurredAt: Maybe<string>;
  source: Maybe<string>;
  landingPage: Maybe<string>;
  referrerUrl: Maybe<string>;
}

export interface RawOrderJourney {
  customerJourneySummary: Maybe<{
    customerOrderIndex: Maybe<number>;
    daysToConversion: Maybe<number>;
    firstVisit: Maybe<RawVisit>;
    lastVisit: Maybe<RawVisit>;
  }>;
}

export interface RawOrderTimeline {
  events: {
    nodes: Array<{
      __typename?: string;
      createdAt: string;
      message: Maybe<string>;
      attributeToUser?: Maybe<boolean>;
      rawMessage?: Maybe<string>;
    }>;
  };
}

export interface RawFulfillmentEvents {
  fulfillments: Array<{
    id: string;
    estimatedDeliveryAt: Maybe<string>;
    inTransitAt: Maybe<string>;
    events: {
      nodes: Array<{
        status: string;
        happenedAt: string;
        message: Maybe<string>;
        city: Maybe<string>;
        province: Maybe<string>;
        country: Maybe<string>;
      }>;
    };
  }>;
}

export interface RawOrderReturns {
  returns: {
    nodes: Array<{
      id: string;
      name: Maybe<string>;
      status: string;
      totalQuantity: Maybe<number>;
      createdAt?: Maybe<string>;
      closedAt?: Maybe<string>;
    }>;
  };
}

/**
 * The optional parts of a pack. A key that is undefined means "not read"
 * (the query failed or wasn't run); null means Shopify returned nothing.
 */
export interface RawOrderExtras {
  history?: Maybe<RawOrderHistory>;
  risk?: Maybe<RawOrderRisk>;
  journey?: Maybe<RawOrderJourney>;
  timeline?: Maybe<RawOrderTimeline>;
  fulfillmentEvents?: Maybe<RawFulfillmentEvents>;
  returns?: Maybe<RawOrderReturns>;
}

export const EXTRA_LABELS: Record<keyof RawOrderExtras, string> = {
  history: "the customer's earlier orders",
  risk: "Shopify's fraud analysis",
  journey: "the customer's visits before buying",
  timeline: "the order timeline",
  fulfillmentEvents: "carrier scan events",
  returns: "returns",
};

export interface RawShop {
  name: string;
  email: Maybe<string>;
  currencyCode: string;
  /** "America/Toronto". Optional so fixtures written before it still type-check. */
  ianaTimezone?: Maybe<string>;
  shopPolicies: Array<{ type: string; body: string }>;
}

/** "12.50" -> 1250. Avoids float drift by splitting on the decimal point. */
export function toCents(amount: Maybe<string | number>): number {
  if (amount === null || amount === undefined || amount === "") return 0;
  const s = typeof amount === "number" ? amount.toFixed(2) : amount.trim();
  const negative = s.startsWith("-");
  const [whole, frac = ""] = s.replace(/^-/, "").split(".");
  if (!/^\d*$/.test(whole) || !/^\d*$/.test(frac)) return 0;
  // Three-decimal currencies (KWD, BHD...) round to the nearest hundredth instead of truncating.
  const padded = (frac + "000").slice(0, 3);
  const cents =
    parseInt(whole || "0", 10) * 100 + parseInt(padded.slice(0, 2), 10) + (Number(padded[2]) >= 5 ? 1 : 0);
  return negative ? -cents : cents;
}

// The REST webhook payload spells two reasons differently from the GraphQL enum.
const REST_REASON_ALIASES: Record<string, DisputeReason> = {
  BANK_NOT_PROCESS: "BANK_CANNOT_PROCESS",
  SUBSCRIPTION_CANCELED: "SUBSCRIPTION_CANCELLED",
};

export function asReason(value: Maybe<string>): DisputeReason {
  const upper = (value ?? "").trim().toUpperCase();
  if (REST_REASON_ALIASES[upper]) return REST_REASON_ALIASES[upper];
  return DISPUTE_REASONS.includes(upper as DisputeReason) ? (upper as DisputeReason) : "GENERAL";
}

export function isKnownStatus(value: Maybe<string>): boolean {
  return DISPUTE_STATUSES.includes((value ?? "").trim().toUpperCase() as DisputeStatus);
}

/**
 * An unknown or missing status reads as NEEDS_RESPONSE, so a new dispute is
 * never hidden. For a dispute we already have, mergeDisputeUpdate keeps the
 * stored status instead (see disputeProvenance).
 */
export function asStatus(value: Maybe<string>): DisputeStatus {
  const upper = (value ?? "").trim().toUpperCase() as DisputeStatus;
  return DISPUTE_STATUSES.includes(upper) ? upper : "NEEDS_RESPONSE";
}

/** Where a normalized dispute came from, for merging it into a stored row. */
export interface DisputeProvenance {
  /** Built from a REST webhook body (possibly late or stale), not a fresh GraphQL read. */
  fromPayload: boolean;
  /** False when Shopify's status wasn't one we know and `status` is only the NEEDS_RESPONSE default. */
  statusKnown: boolean;
}

const provenance = new WeakMap<RemoteDispute, DisputeProvenance>();

/** Provenance of a dispute from normalizeDispute or disputeFromWebhook; anything else counts as a fresh, known read. */
export function disputeProvenance(remote: RemoteDispute): DisputeProvenance {
  return provenance.get(remote) ?? { fromPayload: false, statusKnown: true };
}

function tagged(remote: RemoteDispute, p: DisputeProvenance): RemoteDispute {
  provenance.set(remote, p);
  return remote;
}

export function normalizeDispute(raw: RawDispute): RemoteDispute {
  return tagged({
    id: raw.id,
    evidenceId: raw.disputeEvidence?.id ?? null,
    type: raw.type?.toUpperCase() === "INQUIRY" ? "INQUIRY" : "CHARGEBACK",
    status: asStatus(raw.status),
    reason: asReason(raw.reasonDetails?.reason),
    networkReasonCode: raw.reasonDetails?.networkReasonCode ?? null,
    amountCents: toCents(raw.amount?.amount),
    currencyCode: raw.amount?.currencyCode ?? "USD",
    initiatedAt: raw.initiatedAt,
    evidenceDueBy: raw.evidenceDueBy ?? null,
    evidenceSentOn: raw.evidenceSentOn ?? null,
    finalizedOn: raw.finalizedOn ?? null,
    order: raw.order ? { id: raw.order.id, name: raw.order.name } : null,
  }, { fromPayload: false, statusKnown: isKnownStatus(raw.status) });
}

/**
 * disputes/create and disputes/update webhooks use the REST resource shape.
 * We keep only what we need to upsert the row; the full record (with the
 * evidence id) is fetched from GraphQL right after.
 */
export interface DisputeWebhookPayload {
  id: number | string;
  admin_graphql_api_id?: string;
  order_id?: number | string | null;
  type?: string;
  amount?: string;
  currency?: string;
  reason?: string;
  network_reason_code?: string | null;
  status?: string;
  evidence_due_by?: string | null;
  evidence_sent_on?: string | null;
  finalized_on?: string | null;
  initiated_at?: string;
}

export function disputeFromWebhook(payload: DisputeWebhookPayload): RemoteDispute {
  const orderId = payload.order_id ? `gid://shopify/Order/${payload.order_id}` : null;
  return tagged({
    id: payload.admin_graphql_api_id ?? `gid://shopify/ShopifyPaymentsDispute/${payload.id}`,
    evidenceId: null,
    type: payload.type?.toUpperCase() === "INQUIRY" ? "INQUIRY" : "CHARGEBACK",
    status: asStatus(payload.status),
    reason: asReason(payload.reason),
    networkReasonCode: payload.network_reason_code ?? null,
    amountCents: toCents(payload.amount),
    currencyCode: payload.currency ?? "USD",
    initiatedAt: payload.initiated_at ?? new Date().toISOString(),
    evidenceDueBy: payload.evidence_due_by ?? null,
    evidenceSentOn: payload.evidence_sent_on ?? null,
    finalizedOn: payload.finalized_on ?? null,
    order: orderId ? { id: orderId, name: "" } : null,
  }, { fromPayload: true, statusKnown: isKnownStatus(payload.status) });
}

function address(raw: Maybe<RawAddress>): Address | null {
  if (!raw) return null;
  return {
    name: raw.name ?? null,
    address1: raw.address1 ?? null,
    address2: raw.address2 ?? null,
    city: raw.city ?? null,
    province: raw.province ?? null,
    provinceCode: raw.provinceCode ?? null,
    zip: raw.zip ?? null,
    country: raw.country ?? null,
    countryCode: raw.countryCodeV2 ?? null,
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "..." };

/**
 * ShopPolicy.body is HTML. The evidence quotes it to a bank as plain text,
 * and the checklist judges its length, so tags and entities come out here.
 */
export function policyText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/(p|div|li|h[1-6]|ul|ol|tr|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function policiesFromShop(shop: Maybe<RawShop>): OrderSnapshot["policies"] {
  const find = (type: string) => {
    const body = shop?.shopPolicies.find((p) => p.type === type)?.body;
    return body ? policyText(body) || null : null;
  };
  return {
    refund: find("REFUND_POLICY"),
    shipping: find("SHIPPING_POLICY"),
    terms: find("TERMS_OF_SERVICE"),
  };
}

/** Strips the HTML Shopify puts in event messages and collapses whitespace. */
export function plainText(html: Maybe<string>): string {
  return (html ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const PAID = new Set(["PAID", "PARTIALLY_REFUNDED"]);
const FULFILLED = new Set(["FULFILLED", "PARTIALLY_FULFILLED"]);

/**
 * Counts the customer's orders placed before the disputed one. "Good" means
 * paid, fulfilled, not cancelled and never disputed: the history a bank
 * wants to see in a fraud or "unrecognized" case.
 */
export function customerHistory(
  raw: Maybe<RawOrderHistory>,
  order: { id: string; createdAt: string; clientIp?: Maybe<string>; shippingAddress?: Maybe<RawAddress> },
): CustomerHistory | null {
  const nodes = raw?.customer?.orders?.nodes;
  if (!nodes) return null;
  const placed = Date.parse(order.createdAt);
  const prior = nodes.filter(
    (o) => o.id !== order.id && (Number.isNaN(placed) || Date.parse(o.createdAt) < placed),
  );
  const disputed = (o: (typeof prior)[number]) => (o.disputes ?? []).length > 0;
  const good = prior.filter(
    (o) =>
      !o.cancelledAt &&
      !disputed(o) &&
      PAID.has((o.displayFinancialStatus ?? "").toUpperCase()) &&
      FULFILLED.has((o.displayFulfillmentStatus ?? "").toUpperCase()),
  );
  const first = prior.reduce<string | null>(
    (min, o) => (min === null || o.createdAt < min ? o.createdAt : min),
    null,
  );
  const history: CustomerHistory = {
    priorOrders: prior.length,
    priorGoodOrders: good.length,
    priorDisputed: prior.filter(disputed).length,
    priorRefunded: prior.filter((o) => (o.displayFinancialStatus ?? "").toUpperCase() === "REFUNDED").length,
    firstOrderAt: first,
    sampled: nodes.length,
  };
  // Packs read before the history query asked for IPs and addresses keep no comparison.
  if (nodes.some((o) => o.clientIp !== undefined || o.shippingAddress !== undefined)) {
    history.recent = recentOrders(prior, new Set(good), order, placed);
  }
  return history;
}

const YEAR_MS = 365 * 86_400_000;

/** Earlier orders from the year before the disputed one, compared with it. Only booleans leave here: no IPs or addresses. */
function recentOrders<T extends RawOrderHistoryNode>(
  prior: T[],
  good: Set<T>,
  order: { clientIp?: Maybe<string>; shippingAddress?: Maybe<RawAddress> },
  placed: number,
): EarlierOrder[] {
  const ip = order.clientIp?.trim() || null;
  const ship = address(order.shippingAddress);
  return prior
    .filter((o) => Number.isNaN(placed) || Date.parse(o.createdAt) >= placed - YEAR_MS)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((o) => {
      const theirIp = o.clientIp?.trim() || null;
      const theirShip = address(o.shippingAddress);
      return {
        name: o.name ?? null,
        createdAt: o.createdAt,
        good: good.has(o),
        sameIp: ip && theirIp ? ip === theirIp : null,
        sameShippingAddress: ship && theirShip ? sameAddress(ship, theirShip) : null,
      };
    });
}

const RISK_RANK: Record<string, number> = { NONE: 0, PENDING: 0, LOW: 1, MEDIUM: 2, HIGH: 3 };

export function orderRisk(raw: Maybe<RawOrderRisk>): OrderRisk | null {
  const r = raw?.risk;
  if (!r) return null;
  let level: string | null = null;
  for (const a of r.assessments ?? []) {
    const l = (a.riskLevel ?? "").toUpperCase();
    if (!(l in RISK_RANK)) continue;
    if (level === null || RISK_RANK[l] > RISK_RANK[level]) level = l;
  }
  const facts = (r.assessments ?? [])
    .flatMap((a) => a.facts ?? [])
    .filter((f) => f.description?.trim())
    .map((f) => ({ description: f.description.trim(), sentiment: f.sentiment?.toUpperCase() ?? null }));
  return {
    recommendation: r.recommendation?.toUpperCase() ?? null,
    level,
    // Several providers can report the same fact; keep each sentence once.
    facts: facts.filter((f, i) => facts.findIndex((g) => g.description === f.description) === i).slice(0, 10),
  };
}

function visit(v: Maybe<RawVisit>): CustomerVisit | null {
  if (!v) return null;
  return {
    occurredAt: v.occurredAt ?? null,
    source: v.source ?? null,
    landingPage: v.landingPage ?? null,
    referrerUrl: v.referrerUrl ?? null,
  };
}

export function customerJourney(raw: Maybe<RawOrderJourney>): CustomerJourney | null {
  const j = raw?.customerJourneySummary;
  if (!j) return null;
  return {
    customerOrderIndex: j.customerOrderIndex ?? null,
    daysToConversion: j.daysToConversion ?? null,
    firstVisit: visit(j.firstVisit),
    lastVisit: visit(j.lastVisit),
  };
}

export function timeline(raw: Maybe<RawOrderTimeline>): TimelineEntry[] {
  const nodes = raw?.events?.nodes ?? [];
  return nodes
    .map((e): TimelineEntry => {
      const comment = e.__typename === "CommentEvent";
      return {
        createdAt: e.createdAt,
        kind: comment ? "comment" : "event",
        message: plainText(comment ? (e.rawMessage ?? e.message) : e.message),
        author: comment || e.attributeToUser ? "staff" : null,
      };
    })
    .filter((e) => e.message)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** "Portland, OR"; the country only when there's no city or province. */
function eventLocation(e: { city: Maybe<string>; province: Maybe<string>; country: Maybe<string> }) {
  const parts = [e.city, e.province].map((p) => p?.trim()).filter(Boolean);
  if (!parts.length && e.country?.trim()) parts.push(e.country.trim());
  return parts.length ? parts.join(", ") : null;
}

export function orderReturns(raw: Maybe<RawOrderReturns>): OrderReturn[] {
  return (raw?.returns?.nodes ?? []).map((r) => ({
    name: r.name ?? null,
    status: (r.status ?? "").toUpperCase(),
    createdAt: r.createdAt ?? null,
    closedAt: r.closedAt ?? null,
    totalQuantity: r.totalQuantity ?? null,
  }));
}

export function normalizeOrder(
  raw: RawOrder,
  policies: OrderSnapshot["policies"],
  extras?: RawOrderExtras,
): OrderSnapshot {
  // The payment that was disputed is the successful sale/capture. Fall back to
  // any card transaction so AVS/CVV still show up for authorize-only flows.
  const paid =
    raw.transactions.find(
      (t) => ["SALE", "CAPTURE"].includes(t.kind) && t.status === "SUCCESS",
    ) ??
    raw.transactions.find((t) => t.paymentDetails?.avsResultCode || t.paymentDetails?.cvvResultCode) ??
    raw.transactions[0];
  const details = paid?.paymentDetails ?? null;
  const last4 = details?.number ? details.number.replace(/\D/g, "").slice(-4) || null : null;

  return {
    orderId: raw.id,
    orderName: raw.name,
    createdAt: raw.createdAt,
    totalCents: toCents(raw.totalPriceSet.shopMoney.amount),
    currencyCode: raw.totalPriceSet.shopMoney.currencyCode ?? "USD",
    sourceName: raw.sourceName ?? null,
    tags: raw.tags ?? [],
    customer: raw.customer
      ? {
          id: raw.customer.id,
          firstName: raw.customer.firstName ?? null,
          lastName: raw.customer.lastName ?? null,
          email: raw.customer.email ?? null,
          ordersCount: Number(raw.customer.numberOfOrders ?? 0),
          totalSpentCents: toCents(raw.customer.amountSpent?.amount),
          createdAt: raw.customer.createdAt ?? null,
        }
      : null,
    billingAddress: address(raw.billingAddress),
    shippingAddress: address(raw.shippingAddress),
    lineItems: raw.lineItems.nodes.map((li) => ({
      title: li.title,
      variantTitle: li.variantTitle ?? null,
      sku: li.sku ?? null,
      quantity: li.quantity,
      unitPriceCents: toCents(li.originalUnitPriceSet?.shopMoney.amount),
      requiresShipping: li.requiresShipping ?? true,
      isGiftCard: Boolean(li.isGiftCard),
    })),
    payment: {
      gateway: paid?.gateway ?? null,
      cardBrand: details?.company ?? null,
      last4,
      avsResultCode: details?.avsResultCode ?? null,
      cvvResultCode: details?.cvvResultCode ?? null,
      browserIp: raw.clientIp ?? null,
    },
    fulfillments: raw.fulfillments.map((f) => {
      const tracking = f.trackingInfo[0];
      const scans = f.id ? extras?.fulfillmentEvents?.fulfillments.find((x) => x.id === f.id) : undefined;
      const more: Partial<OrderSnapshot["fulfillments"][number]> = {};
      if (scans) {
        more.estimatedDeliveryAt = scans.estimatedDeliveryAt ?? null;
        more.inTransitAt = scans.inTransitAt ?? null;
        more.events = (scans.events?.nodes ?? [])
          .map(
            (e): FulfillmentEvent => ({
              status: (e.status ?? "").toUpperCase(),
              happenedAt: e.happenedAt,
              message: e.message?.trim() || null,
              location: eventLocation(e),
            }),
          )
          .sort((a, b) => a.happenedAt.localeCompare(b.happenedAt));
      }
      return {
        ...more,
        status: f.status,
        displayStatus: f.displayStatus ?? null,
        createdAt: f.createdAt,
        deliveredAt: f.deliveredAt ?? null,
        trackingCompany: tracking?.company ?? null,
        trackingNumber: tracking?.number ?? null,
        trackingUrl: tracking?.url ?? null,
      };
    }),
    refunds: raw.refunds.map((r) => ({
      createdAt: r.createdAt,
      amountCents: toCents(r.totalRefundedSet.shopMoney.amount),
      note: r.note ?? null,
    })),
    policies,
    ...coreExtras(raw),
    ...optionalExtras(raw, extras),
  };
}

function coreExtras(raw: RawOrder): Partial<OrderSnapshot> {
  const out: Partial<OrderSnapshot> = {
    email: raw.email ?? null,
    note: raw.note?.trim() || null,
    customAttributes: (raw.customAttributes ?? [])
      .filter((a) => a.key && a.value?.trim())
      .map((a) => ({ key: a.key, value: a.value!.trim() })),
    discountCodes: raw.discountCodes ?? [],
    edited: Boolean(raw.edited),
    cancelledAt: raw.cancelledAt ?? null,
    cancelReason: raw.cancelReason ?? null,
    financialStatus: raw.displayFinancialStatus ?? null,
  };
  return out;
}

/** Copies whichever optional parts were read; lists the ones that weren't. */
function optionalExtras(raw: RawOrder, extras: RawOrderExtras | undefined): Partial<OrderSnapshot> {
  if (!extras) return {};
  const out: Partial<OrderSnapshot> = {};
  const unavailable: string[] = [];
  const read = <K extends keyof RawOrderExtras>(key: K, fn: (v: RawOrderExtras[K]) => void) => {
    if (extras[key] === undefined) unavailable.push(EXTRA_LABELS[key]);
    else fn(extras[key]);
  };
  read("history", (v) => (out.customerHistory = raw.customer ? customerHistory(v, raw) : null));
  read("risk", (v) => (out.risk = orderRisk(v)));
  read("journey", (v) => (out.journey = customerJourney(v)));
  read("timeline", (v) => (out.timeline = timeline(v)));
  read("returns", (v) => (out.returns = orderReturns(v)));
  read("fulfillmentEvents", () => undefined); // merged into fulfillments above
  out.unavailable = unavailable;
  return out;
}
