// Scores an evidence pack for the dispute's reason code and recommends
// fight / accept / review. Pure and deterministic: the AI drafter writes the
// words, but whether a dispute is worth fighting is decided here, where a
// merchant (and a test) can read exactly why.

import { deadlinePassed } from "./deadline";
import { lookupNetworkCode, networkFromBrand } from "./network-codes";
import type {
  Address,
  Assessment,
  DisputeReason,
  EarlierOrder,
  EvidenceItem,
  OrderReturn,
  OrderRisk,
  OrderSnapshot,
  Recommendation,
  RemoteDispute,
} from "./types";

// Card networks' AVS codes, grouped. Codes differ slightly by network; these
// are the ones Shopify Payments surfaces.
const AVS_FULL = new Set(["Y", "X", "D", "F", "M"]);
const AVS_PARTIAL = new Set(["A", "B", "P", "W", "Z"]);
const AVS_NONE = new Set(["N", "C"]);

export type AvsMatch = "full" | "partial" | "none" | "unknown";
export type CvvMatch = "match" | "no_match" | "unknown";

export function avsMatch(code: string | null | undefined): AvsMatch {
  const c = (code ?? "").trim().toUpperCase();
  if (AVS_FULL.has(c)) return "full";
  if (AVS_PARTIAL.has(c)) return "partial";
  if (AVS_NONE.has(c)) return "none";
  return "unknown";
}

export function cvvMatch(code: string | null | undefined): CvvMatch {
  const c = (code ?? "").trim().toUpperCase();
  if (c === "M") return "match";
  if (c === "N") return "no_match";
  return "unknown";
}

function norm(s: string | null | undefined) {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function sameAddress(a: Address | null, b: Address | null): boolean {
  if (!a || !b) return false;
  return (
    norm(a.address1) !== "" &&
    norm(a.address1) === norm(b.address1) &&
    norm(a.zip) === norm(b.zip) &&
    norm(a.countryCode ?? a.country) === norm(b.countryCode ?? b.country)
  );
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "unknown date";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown date";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatMoney(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

const strong = (key: string, label: string, detail: string, weight: number): EvidenceItem => ({
  key,
  label,
  status: "strong",
  detail,
  weight,
});
const weak = (key: string, label: string, detail: string, weight: number): EvidenceItem => ({
  key,
  label,
  status: "weak",
  detail,
  weight,
});
const missing = (key: string, label: string, detail: string, weight: number): EvidenceItem => ({
  key,
  label,
  status: "missing",
  detail,
  weight,
});

// --- individual checks -------------------------------------------------------

/** True when nothing on the order needs shipping: digital goods, gift cards, services. */
export function isDigitalOrder(s: OrderSnapshot): boolean {
  return s.lineItems.length > 0 && !s.lineItems.some((li) => li.requiresShipping);
}

type Fulfillment = OrderSnapshot["fulfillments"][number];

/** The fulfillment's latest DELIVERED carrier scan, when the pack has scan events. */
export function deliveredScan(f: Fulfillment) {
  return [...(f.events ?? [])].reverse().find((x) => x.status === "DELIVERED") ?? null;
}

export function isDelivered(f: Fulfillment): boolean {
  return f.displayStatus === "DELIVERED" || Boolean(f.deliveredAt) || deliveredScan(f) !== null;
}

/** The carrier's delivery date: the delivered scan, else Shopify's deliveredAt. Never the ship date. */
export function deliveredAtOf(f: Fulfillment): string | null {
  return deliveredScan(f)?.happenedAt ?? f.deliveredAt ?? null;
}

/** The carrier's delivered scan, if the pack has scan events. Cancelled fulfillments are ignored. */
export function deliveredEvent(s: OrderSnapshot) {
  for (const f of s.fulfillments) {
    if (f.status === "CANCELLED") continue;
    const e = deliveredScan(f);
    if (e) return { fulfillment: f, event: e };
  }
  return null;
}

function deliveryCheck(s: OrderSnapshot, weight: number, now = new Date()): EvidenceItem {
  const label = "Delivery confirmation";
  const shipped = s.fulfillments.filter((f) => f.status !== "CANCELLED");
  const delivered = shipped.filter(isDelivered);
  if (delivered.length) {
    const first = deliveredEvent(s)?.fulfillment ?? delivered[0];
    const carrier = first.trackingCompany ?? "The carrier";
    // Never use the fulfillment date as a delivery date: that would put a
    // date in front of the bank that the carrier never reported.
    const at = deliveredAtOf(first);
    const when = at ? ` on ${formatDate(at)}` : "";
    const location = deliveredScan(first)?.location;
    const where = location ? ` in ${location}` : "";
    if (delivered.length < shipped.length) {
      return weak(
        "delivery",
        label,
        `${delivered.length} of ${shipped.length} shipments confirmed delivered; the rest have no delivery scan.`,
        weight,
      );
    }
    return strong("delivery", label, `${carrier} shows the order delivered${when}${where}.`, weight);
  }
  const events = shipped.flatMap((f) => f.events ?? []);
  const attempted = events.filter((e) => e.status === "ATTEMPTED_DELIVERY").pop();
  if (attempted) {
    return weak(
      "delivery",
      label,
      `The carrier attempted delivery on ${formatDate(attempted.happenedAt)}${attempted.location ? ` in ${attempted.location}` : ""} but hasn't confirmed it.`,
      weight,
    );
  }
  const outForDelivery = events.filter((e) => e.status === "OUT_FOR_DELIVERY").pop();
  if (outForDelivery) {
    return weak("delivery", label, `Out for delivery on ${formatDate(outForDelivery.happenedAt)}; no delivered scan yet.`, weight);
  }
  if (shipped.some((f) => f.trackingNumber)) {
    const eta = shipped.map((f) => f.estimatedDeliveryAt).find(Boolean);
    if (eta && new Date(eta) < now) {
      return weak(
        "delivery",
        label,
        `Shipped with tracking and expected by ${formatDate(eta)}, but the carrier has not confirmed delivery.`,
        weight,
      );
    }
    return weak("delivery", label, "Shipped with tracking, but the carrier has not confirmed delivery.", weight);
  }
  if (shipped.length) {
    return weak("delivery", label, "Marked fulfilled without a tracking number.", weight);
  }
  return missing("delivery", label, "The order was never fulfilled.", weight);
}

/** For orders with nothing to ship, "delivered" means the order was fulfilled (download, code, access). */
function digitalDeliveryCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Digital delivery";
  const done = s.fulfillments.find((f) => f.status === "SUCCESS");
  const giftCards = s.lineItems.some((li) => li.isGiftCard);
  if (done) {
    return strong(
      "digital_delivery",
      label,
      `Nothing on the order needed shipping; it was fulfilled on ${formatDate(done.createdAt)}${giftCards ? " (gift card issued)" : ""}.`,
      weight,
    );
  }
  return weak(
    "digital_delivery",
    label,
    "Nothing on the order needed shipping, but it isn't marked fulfilled. Add proof of download or account access.",
    weight,
  );
}

function trackingCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Tracking number";
  // A cancelled fulfillment's tracking number proves nothing was shipped on it.
  const tracked = s.fulfillments.find((f) => f.status !== "CANCELLED" && f.trackingNumber);
  if (tracked) {
    return strong(
      "tracking",
      label,
      `${tracked.trackingCompany ?? "Carrier"} tracking ${tracked.trackingNumber}.`,
      weight,
    );
  }
  return missing("tracking", label, "No tracking number on any fulfillment.", weight);
}

function shippingMatchesBilling(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Shipped to the billing address";
  if (!s.lineItems.some((li) => li.requiresShipping)) {
    return weak("address_match", label, "Digital or non-shipping order; no address to compare.", weight);
  }
  const ship = s.shippingAddress;
  const bill = s.billingAddress;
  if (sameAddress(ship, bill)) {
    return strong("address_match", label, "Shipping and billing addresses are the same.", weight);
  }
  if (!ship || !bill) {
    return weak("address_match", label, "The order is missing a shipping or billing address to compare.", weight);
  }
  const sameName = norm(ship.name) !== "" && norm(ship.name) === norm(bill.name);
  const sameArea =
    norm(ship.zip) !== "" &&
    norm(ship.zip) === norm(bill.zip) &&
    norm(ship.countryCode ?? ship.country) === norm(bill.countryCode ?? bill.country);
  if (sameArea) {
    return weak(
      "address_match",
      label,
      `Shipped to a different street in the billing postal code${sameName ? ", to the cardholder's name" : ""}.`,
      weight,
    );
  }
  return weak(
    "address_match",
    label,
    `Shipping address differs from the billing address${sameName ? " (same name on both)" : ""}.`,
    weight,
  );
}

function avsCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Address verification (AVS)";
  const code = s.payment.avsResultCode?.trim().toUpperCase() || null;
  switch (avsMatch(code)) {
    case "full":
      return strong("avs", label, `The card issuer matched the billing street and postal code (AVS ${code}).`, weight);
    case "partial":
      return weak("avs", label, `The issuer matched part of the billing address (AVS ${code}).`, weight);
    case "none":
      return missing("avs", label, `The billing address did not match the card (AVS ${code}).`, weight);
    default:
      // U, R, S, G…: the issuer couldn't or didn't check the address.
      return missing(
        "avs",
        label,
        code ? `The card issuer did not verify the address (AVS ${code}).` : "No AVS result on the payment.",
        weight,
      );
  }
}

function cvvCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Security code (CVV)";
  const code = s.payment.cvvResultCode;
  switch (cvvMatch(code)) {
    case "match":
      return strong("cvv", label, "The card's security code was entered correctly.", weight);
    case "no_match":
      return missing("cvv", label, "The security code did not match.", weight);
    default:
      return missing("cvv", label, "No CVV result on the payment.", weight);
  }
}

/** Whole days between the customer account's creation and the order. */
export function accountAgeDays(s: OrderSnapshot): number | null {
  const created = s.customer?.createdAt ? Date.parse(s.customer.createdAt) : NaN;
  const placed = Date.parse(s.createdAt);
  if (Number.isNaN(created) || Number.isNaN(placed)) return null;
  return Math.max(0, Math.floor((placed - created) / 86_400_000));
}

function ageText(days: number): string {
  if (days >= 730) return `${Math.floor(days / 365)} years`;
  if (days >= 60) return `${Math.floor(days / 30)} months`;
  return `${days} day${days === 1 ? "" : "s"}`;
}

function customerHistoryCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Customer history";
  const c = s.customer;
  if (!c) return missing("history", label, "Guest checkout with no customer record.", weight);
  const age = accountAgeDays(s);
  const since = age !== null && age >= 30 ? `, account ${ageText(age)} old` : "";
  const h = s.customerHistory;
  if (h) {
    if (h.priorDisputed > 0) {
      return weak(
        "history",
        label,
        `${h.priorOrders} earlier order${h.priorOrders === 1 ? "" : "s"}, but ${h.priorDisputed} of them ${h.priorDisputed === 1 ? "was" : "were"} disputed too.`,
        weight,
      );
    }
    if (h.priorGoodOrders >= 2) {
      return strong(
        "history",
        label,
        `${h.priorGoodOrders} earlier paid and fulfilled orders with no disputes, the first on ${formatDate(h.firstOrderAt)}${since}.`,
        weight,
      );
    }
    if (h.priorGoodOrders === 1) {
      return weak("history", label, `One earlier paid and fulfilled order with no dispute${since}.`, weight);
    }
    if (h.priorOrders > 0) {
      return weak(
        "history",
        label,
        `${h.priorOrders} earlier order${h.priorOrders === 1 ? "" : "s"}, none both paid and fulfilled.`,
        weight,
      );
    }
    if (age !== null && age >= 180) {
      return weak("history", label, `First order, from an account opened ${ageText(age)} earlier.`, weight);
    }
    return missing("history", label, "First order from this customer.", weight);
  }
  const prior = Math.max(0, c.ordersCount - 1);
  if (prior >= 2) {
    return strong(
      "history",
      label,
      `Returning customer with ${prior} earlier orders (${formatMoney(c.totalSpentCents, s.currencyCode)} lifetime${since}).`,
      weight,
    );
  }
  if (prior === 1) return weak("history", label, `One earlier order from this customer${since}.`, weight);
  return missing("history", label, "First order from this customer.", weight);
}

function visitSource(v: { source: string | null; referrerUrl: string | null } | null | undefined): string | null {
  if (!v) return null;
  const src = v.source?.trim();
  if (src && !/^(direct|unknown)$/i.test(src)) return src;
  if (v.referrerUrl) {
    try {
      return new URL(v.referrerUrl).hostname.replace(/^www\./, "");
    } catch {
      return null;
    }
  }
  return null;
}

/** "The customer first visited 3 days before buying, from google." or null. */
export function journeySentence(s: OrderSnapshot): string | null {
  const j = s.journey;
  if (!j) return null;
  const parts: string[] = [];
  if (j.daysToConversion !== null && j.daysToConversion > 0) {
    const from = visitSource(j.firstVisit);
    parts.push(
      `The customer first visited the store ${j.daysToConversion} day${j.daysToConversion === 1 ? "" : "s"} before buying${from ? `, from ${from}` : ""}.`,
    );
  }
  if (j.customerOrderIndex !== null && j.customerOrderIndex > 1) {
    parts.push(`This was their order number ${j.customerOrderIndex} with the store.`);
  }
  return parts.length ? parts.join(" ") : null;
}

function ipCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "Purchase IP address";
  const journey = journeySentence(s);
  if (s.payment.browserIp) {
    return weak("ip", label, `Order placed from IP ${s.payment.browserIp}.${journey ? ` ${journey}` : ""}`, weight);
  }
  return missing("ip", label, "No browser IP recorded (POS or draft order).", weight);
}

/** Shopify returned an actual rating (not "no result" or still pending). */
export function riskKnown(risk: OrderRisk | null | undefined): boolean {
  if (!risk) return false;
  const level = risk.level ?? "NONE";
  const rec = risk.recommendation ?? "NONE";
  return !["NONE", "PENDING"].includes(level) || rec !== "NONE";
}

function riskCheck(risk: OrderRisk, weight: number): EvidenceItem {
  const label = "Shopify fraud analysis";
  const level = risk.level ?? "NONE";
  const rec = risk.recommendation ?? "NONE";
  const negatives = risk.facts.filter((f) => f.sentiment === "NEGATIVE").map((f) => f.description);
  if (level === "HIGH" || rec === "CANCEL") {
    return missing(
      "risk",
      label,
      `Shopify rated the order high risk before it shipped${negatives.length ? `: ${negatives.slice(0, 2).join("; ")}` : ""}.`,
      weight,
    );
  }
  if (level === "MEDIUM" || rec === "INVESTIGATE") {
    return weak(
      "risk",
      label,
      `Shopify rated the order medium risk${negatives.length ? `: ${negatives.slice(0, 2).join("; ")}` : ""}.`,
      weight,
    );
  }
  if (level === "LOW" || rec === "ACCEPT") {
    return strong("risk", label, "Shopify's fraud analysis rated the order low risk.", weight);
  }
  return weak("risk", label, "Shopify's fraud analysis gave no clear rating for this order.", weight);
}

/** Staff comments on the order timeline. */
export function staffComments(s: OrderSnapshot) {
  return (s.timeline ?? []).filter((e) => e.kind === "comment");
}

function communicationCheck(s: OrderSnapshot, merchantNotes: string | null | undefined, weight: number): EvidenceItem | null {
  const label = "Customer communication";
  const notes = merchantNotes?.trim();
  const comments = staffComments(s);
  if (notes) {
    return strong(
      "communication",
      label,
      // Staff comments are never sent to the bank; only the merchant's notes are.
      `Your notes for this dispute go into the response the next time you draft it${comments.length ? `. The ${comments.length} staff comment${comments.length === 1 ? "" : "s"} on the order timeline stay private` : ""}.`,
      weight,
    );
  }
  if (comments.length) {
    return weak(
      "communication",
      label,
      `${comments.length} staff comment${comments.length === 1 ? "" : "s"} on the order timeline. Add the customer's emails or messages as notes on this dispute to strengthen it.`,
      weight,
    );
  }
  return null;
}

const OPEN_RETURN = new Set(["REQUESTED", "OPEN"]);

function returnCheck(s: OrderSnapshot, d: RemoteDispute, returns: OrderReturn[], weight: number): EvidenceItem {
  const label = "Return history";
  const refunded = s.refunds.reduce((sum, r) => sum + r.amountCents, 0);
  const open = returns.find((r) => OPEN_RETURN.has(r.status));
  const closed = returns.find((r) => r.status === "CLOSED");
  const declined = returns.find((r) => r.status === "DECLINED");
  const name = (r: OrderReturn) => (r.name ? `Return ${r.name}` : "A return");
  if (open) {
    return missing(
      "returns",
      label,
      `${name(open)} is still ${open.status === "REQUESTED" ? "waiting for your approval" : "open"}. Finish it (refund or decline with a reason) before responding.`,
      weight,
    );
  }
  if (closed) {
    if (refunded > 0) {
      return strong("returns", label, `${name(closed)} was received and refunded${closed.closedAt ? ` on ${formatDate(closed.closedAt)}` : ""}.`, weight);
    }
    return weak("returns", label, `${name(closed)} was closed without a refund on the order. Explain why in the response.`, weight);
  }
  if (declined) {
    return weak("returns", label, `You declined ${name(declined).toLowerCase()}. Quote the refund policy rule it broke.`, weight);
  }
  return strong(
    "returns",
    label,
    d.reason === "CREDIT_NOT_PROCESSED"
      ? "The customer never started a return, so no credit was due under the refund policy."
      : "The customer never started a return, as the refund policy asks.",
    weight,
  );
}

function policyCheck(
  key: "refund_policy" | "shipping_policy" | "terms",
  text: string | null,
  weight: number,
): EvidenceItem {
  const labels = {
    refund_policy: "Refund policy",
    shipping_policy: "Shipping policy",
    terms: "Terms of service / cancellation policy",
  } as const;
  if (text && text.length >= 80) {
    return strong(key, labels[key], "Published on the store and shown at checkout.", weight);
  }
  if (text) return weak(key, labels[key], "Published, but very short.", weight);
  return missing(key, labels[key], "Not published in Shopify settings.", weight);
}

export function refundedCents(s: OrderSnapshot): number {
  return s.refunds.reduce((sum, r) => sum + r.amountCents, 0);
}

/** Refunds are in the order's currency; only compare them with the dispute when the currencies agree. */
export function fullyRefunded(s: OrderSnapshot, d: RemoteDispute): boolean {
  const refunded = refundedCents(s);
  return refunded > 0 && refunded >= d.amountCents && s.currencyCode === d.currencyCode;
}

function refundCheck(s: OrderSnapshot, d: RemoteDispute, weight: number): EvidenceItem {
  const label = "Refund issued";
  const refunded = refundedCents(s);
  if (fullyRefunded(s, d)) {
    return strong(
      "refund",
      label,
      `Refunded ${formatMoney(refunded, s.currencyCode)} on ${formatDate(s.refunds[s.refunds.length - 1]?.createdAt)}.`,
      weight,
    );
  }
  if (refunded > 0) {
    return weak("refund", label, `Partially refunded (${formatMoney(refunded, s.currencyCode)}).`, weight);
  }
  return missing("refund", label, "No refund has been issued.", weight);
}

function productDescriptionCheck(s: OrderSnapshot, weight: number): EvidenceItem {
  const label = "What was sold";
  if (s.lineItems.length && s.lineItems.every((li) => li.sku || li.variantTitle)) {
    return strong("product", label, `${s.lineItems.length} line item(s) with SKU or variant detail.`, weight);
  }
  if (s.lineItems.length) return weak("product", label, "Line items have no SKU or variant detail.", weight);
  return missing("product", label, "No line items on the order.", weight);
}

// --- Visa Compelling Evidence 3.0 ---------------------------------------------
// On a Visa 10.4 (card-absent fraud) dispute, two or more earlier undisputed
// transactions on the same card, 120 to 365 days before the dispute, that
// share data with the disputed one let the merchant shift liability back to
// the issuer. Visa wants two matching data points, one of them the IP address
// or device. Shopify doesn't share device IDs, so we count an earlier order
// only when both its IP address and its shipping address match. We can't see
// which card paid for earlier orders; the fix hint asks the merchant to check.

const DAY_MS = 86_400_000;
export const CE3_MIN_DAYS = 120;
export const CE3_MAX_DAYS = 365;

export interface VisaCe3 {
  /** Undisputed orders in the window with the same IP and shipping address, newest first. */
  qualifying: EarlierOrder[];
  /** Undisputed orders in the window that match on only one of the two. */
  partial: EarlierOrder[];
  /** Two or more qualifying orders. */
  eligible: boolean;
}

/** A Visa card-absent fraud dispute (10.4), by its network code, or a fraud claim on a Visa card with no code. */
export function isVisaCardAbsentFraud(d: RemoteDispute, s: OrderSnapshot): boolean {
  if (!FRAUD_REASONS.includes(d.reason)) return false;
  const code = lookupNetworkCode(d.networkReasonCode, s.payment.cardBrand);
  if (code) return code.network === "visa" && code.code === "10.4";
  return !d.networkReasonCode?.trim() && d.reason === "FRAUDULENT" && networkFromBrand(s.payment.cardBrand) === "visa";
}

/** Null when the rule doesn't apply or the pack has no earlier-order comparison. */
export function visaCe3(d: RemoteDispute, s: OrderSnapshot): VisaCe3 | null {
  const recent = s.customerHistory?.recent;
  const disputed = Date.parse(d.initiatedAt);
  if (!recent || Number.isNaN(disputed) || !isVisaCardAbsentFraud(d, s)) return null;
  const inWindow = recent.filter((o) => {
    const days = (disputed - Date.parse(o.createdAt)) / DAY_MS;
    return o.good && days >= CE3_MIN_DAYS && days <= CE3_MAX_DAYS;
  });
  const qualifying = inWindow.filter((o) => o.sameIp === true && o.sameShippingAddress === true);
  const partial = inWindow.filter((o) => !qualifying.includes(o) && (o.sameIp === true || o.sameShippingAddress === true));
  return { qualifying, partial, eligible: qualifying.length >= 2 };
}

/** "#1001 on Jan 3, 2026, #1002 on Mar 9, 2026" (oldest first, at most `max`). */
export function earlierOrderList(orders: EarlierOrder[], max = 3): string {
  return [...orders]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, max)
    .map((o) => `${o.name ?? "an order"} on ${formatDate(o.createdAt)}`)
    .join(", ");
}

/**
 * Strong (and scored) only when the rule is met. Short of it the item is
 * weightless: it tells the merchant how close they are without lowering the
 * score of a fraud case that never could have used the rule.
 */
function visaCe3Check(d: RemoteDispute, s: OrderSnapshot): EvidenceItem | null {
  const ce3 = visaCe3(d, s);
  if (!ce3) return null;
  const key = "visa_ce3";
  const label = "Visa Compelling Evidence 3.0";
  const window = `${CE3_MIN_DAYS} to ${CE3_MAX_DAYS} days before this dispute`;
  if (ce3.eligible) {
    const n = ce3.qualifying.length;
    return strong(
      key,
      label,
      `${n} earlier undisputed orders from ${window} came from the same IP address and shipped to the same address (${earlierOrderList(ce3.qualifying)}${n > 3 ? ", and more" : ""}). If they were paid with the same card, Visa's rule moves the liability back to the cardholder's bank.`,
      20,
    );
  }
  if (ce3.qualifying.length === 1) {
    return weak(key, label, `One earlier undisputed order from ${window} (${earlierOrderList(ce3.qualifying)}) shares the IP address and shipping address. Visa needs two.`, 0);
  }
  if (ce3.partial.length) {
    const n = ce3.partial.length;
    return weak(
      key,
      label,
      `${n} earlier undisputed order${n === 1 ? "" : "s"} from ${window} share${n === 1 ? "s" : ""} the IP address or the shipping address, but not both. Visa needs two orders that match on both.`,
      0,
    );
  }
  return null;
}

// --- checklists per reason ---------------------------------------------------

export interface ChecklistOptions {
  /** What the merchant wrote on the dispute page (emails, calls, anything we can't see). */
  merchantNotes?: string | null;
  now?: Date;
}

const FRAUD_REASONS: DisputeReason[] = ["FRAUDULENT", "UNRECOGNIZED", "DEBIT_NOT_AUTHORIZED"];

function baseChecklist(d: RemoteDispute, s: OrderSnapshot, now: Date): EvidenceItem[] {
  const delivery = (w: number) => deliveryCheck(s, w, now);
  switch (d.reason) {
    case "PRODUCT_NOT_RECEIVED":
      if (isDigitalOrder(s)) {
        // Nothing shipped, so tracking and addresses prove nothing: the case is
        // that the customer got the download/code and agreed to the terms.
        return [
          digitalDeliveryCheck(s, 40),
          ipCheck(s, 15),
          customerHistoryCheck(s, 15),
          policyCheck("terms", s.policies.terms, 15),
          policyCheck("refund_policy", s.policies.refund, 15),
        ];
      }
      return [
        delivery(40),
        trackingCheck(s, 20),
        shippingMatchesBilling(s, 15),
        customerHistoryCheck(s, 10),
        policyCheck("shipping_policy", s.policies.shipping, 15),
      ];
    case "FRAUDULENT":
    case "UNRECOGNIZED":
    case "DEBIT_NOT_AUTHORIZED":
      return [
        avsCheck(s, 25),
        cvvCheck(s, 20),
        isDigitalOrder(s) ? digitalDeliveryCheck(s, 20) : delivery(20),
        shippingMatchesBilling(s, 10),
        customerHistoryCheck(s, 15),
        ipCheck(s, 10),
      ];
    case "PRODUCT_UNACCEPTABLE":
      return [
        policyCheck("refund_policy", s.policies.refund, 30),
        productDescriptionCheck(s, 20),
        delivery(25),
        customerHistoryCheck(s, 10),
        trackingCheck(s, 15),
      ];
    case "CREDIT_NOT_PROCESSED":
      return [
        refundCheck(s, d, 50),
        policyCheck("refund_policy", s.policies.refund, 35),
        delivery(15),
      ];
    case "SUBSCRIPTION_CANCELLED":
      return [
        policyCheck("terms", s.policies.terms, 40),
        policyCheck("refund_policy", s.policies.refund, 20),
        customerHistoryCheck(s, 20),
        delivery(20),
      ];
    case "DUPLICATE":
      return [
        productDescriptionCheck(s, 30),
        delivery(30),
        refundCheck(s, d, 20),
        customerHistoryCheck(s, 20),
      ];
    default:
      return [
        delivery(30),
        avsCheck(s, 15),
        cvvCheck(s, 10),
        customerHistoryCheck(s, 15),
        policyCheck("refund_policy", s.policies.refund, 15),
        productDescriptionCheck(s, 15),
      ];
  }
}

/**
 * The reason's core checks, then extra items for evidence that only some
 * packs have (Shopify's risk analysis, returns, the merchant's notes). Extra
 * items appear only when the pack holds that data, so a pack built before
 * they existed scores the same as it did.
 */
export function checklistFor(d: RemoteDispute, s: OrderSnapshot, opts: ChecklistOptions = {}): EvidenceItem[] {
  const items = baseChecklist(d, s, opts.now ?? new Date());
  if (FRAUD_REASONS.includes(d.reason) && riskKnown(s.risk)) items.push(riskCheck(s.risk!, 15));
  const ce3 = visaCe3Check(d, s);
  if (ce3) items.push(ce3);
  if ((d.reason === "PRODUCT_UNACCEPTABLE" || d.reason === "CREDIT_NOT_PROCESSED") && s.returns) {
    items.push(returnCheck(s, d, s.returns, 20));
  }
  const communication = communicationCheck(s, opts.merchantNotes, 15);
  if (communication) items.push(communication);
  return items;
}

export function scoreChecklist(items: EvidenceItem[]): number {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  if (!total) return 0;
  const earned = items.reduce(
    (sum, i) => sum + (i.status === "strong" ? i.weight : i.status === "weak" ? i.weight * 0.4 : 0),
    0,
  );
  return Math.round((earned / total) * 100);
}

export const FIGHT_THRESHOLD = 65;
export const ACCEPT_THRESHOLD = 35;

export interface AssessOptions {
  /** Below this amount, only clearly winnable disputes are worth the merchant's time. */
  minFightAmountCents?: number;
  /** Currency the minimum is set in (the shop's). A dispute in another currency is not compared with it. */
  shopCurrencyCode?: string;
  now?: Date;
  /** The merchant's own evidence notes on the dispute. */
  merchantNotes?: string | null;
}

const REASON_LABEL: Record<DisputeReason, string> = {
  BANK_CANNOT_PROCESS: "bank cannot process",
  CREDIT_NOT_PROCESSED: "credit not processed",
  CUSTOMER_INITIATED: "customer initiated",
  DEBIT_NOT_AUTHORIZED: "debit not authorized",
  DUPLICATE: "duplicate charge",
  FRAUDULENT: "fraudulent",
  GENERAL: "general",
  INCORRECT_ACCOUNT_DETAILS: "incorrect account details",
  INSUFFICIENT_FUNDS: "insufficient funds",
  PRODUCT_NOT_RECEIVED: "product not received",
  PRODUCT_UNACCEPTABLE: "product unacceptable",
  SUBSCRIPTION_CANCELLED: "subscription cancelled",
  UNRECOGNIZED: "unrecognized charge",
};

export function reasonLabel(reason: DisputeReason): string {
  return REASON_LABEL[reason] ?? reason.toLowerCase().replace(/_/g, " ");
}

export function assess(
  d: RemoteDispute,
  s: OrderSnapshot,
  opts: AssessOptions = {},
): Assessment {
  const now = opts.now ?? new Date();
  const checklist = checklistFor(d, s, { merchantNotes: opts.merchantNotes, now });
  const score = scoreChecklist(checklist);
  const reasons: string[] = [];
  let recommendation: Recommendation;

  const strongItems = checklist.filter((i) => i.status === "strong");
  const missingItems = checklist.filter((i) => i.status === "missing");
  const pastDue = deadlinePassed(d.evidenceDueBy, now);
  // A clear win is not downgraded by the merchant's minimum amount.
  let clearWin = false;

  const neverShipped =
    s.lineItems.some((li) => li.requiresShipping) && !s.fulfillments.some((f) => f.status !== "CANCELLED");

  if (fullyRefunded(s, d)) {
    recommendation = "FIGHT";
    clearWin = true;
    reasons.push(
      d.reason === "CREDIT_NOT_PROCESSED"
        ? "You already refunded this order, which is exactly what the cardholder says didn't happen."
        : `You already refunded ${formatMoney(refundedCents(s), s.currencyCode)}; if the chargeback stands, the cardholder is paid twice.`,
    );
  } else if (d.reason === "PRODUCT_NOT_RECEIVED" && neverShipped) {
    recommendation = "ACCEPT";
    reasons.push(
      "The order was never fulfilled, so there is no delivery to prove. Banks side with the cardholder here; ship it or refund instead.",
    );
  } else if (score >= FIGHT_THRESHOLD) {
    recommendation = "FIGHT";
    reasons.push(`Evidence is strong for a "${reasonLabel(d.reason)}" dispute (${score}/100).`);
  } else if (score < ACCEPT_THRESHOLD) {
    recommendation = "ACCEPT";
    reasons.push(`Evidence is thin for a "${reasonLabel(d.reason)}" dispute (${score}/100); banks rarely reverse these without it.`);
  } else {
    recommendation = "REVIEW";
    reasons.push(`Evidence is mixed (${score}/100). Worth fighting if you can add something we couldn't see, like customer emails.`);
  }

  if (
    recommendation !== "ACCEPT" &&
    !clearWin &&
    opts.minFightAmountCents &&
    (!opts.shopCurrencyCode || opts.shopCurrencyCode === d.currencyCode) &&
    d.amountCents < opts.minFightAmountCents &&
    score < FIGHT_THRESHOLD + 15
  ) {
    recommendation = "ACCEPT";
    reasons.push(
      `At ${formatMoney(d.amountCents, d.currencyCode)} it is under your ${formatMoney(opts.minFightAmountCents, d.currencyCode)} minimum, and the case isn't a clear win.`,
    );
  }

  if (d.type === "INQUIRY" && recommendation === "ACCEPT") {
    recommendation = "REVIEW";
    reasons.push("This is an inquiry, not a chargeback yet. Answering is free and can stop it from escalating.");
  }

  const highRisk = s.risk && (s.risk.level === "HIGH" || s.risk.recommendation === "CANCEL");
  if (highRisk && FRAUD_REASONS.includes(d.reason)) {
    reasons.push("Shopify rated this order high risk before it shipped. Fraud claims on flagged orders are hard to win.");
  }
  if (s.cancelledAt) {
    const refunded = refundedCents(s);
    reasons.push(
      refunded > 0
        ? `The order was cancelled on ${formatDate(s.cancelledAt)} and ${formatMoney(refunded, s.currencyCode)} was refunded.`
        : `The order was cancelled on ${formatDate(s.cancelledAt)} with no refund recorded. Check the payment before responding.`,
    );
  }
  if (d.reason === "DUPLICATE" && s.edited) {
    reasons.push("The order was edited after it was placed. A second charge can be for items added in the edit; say so in the response.");
  }
  const openReturn = (s.returns ?? []).find((r) => OPEN_RETURN.has(r.status));
  if (openReturn && d.reason !== "PRODUCT_UNACCEPTABLE" && d.reason !== "CREDIT_NOT_PROCESSED") {
    reasons.push(`A return on this order is still ${openReturn.status === "REQUESTED" ? "waiting for approval" : "open"}.`);
  }

  if (strongItems.length) {
    reasons.push(`Strongest points: ${strongItems.map((i) => i.label.toLowerCase()).join(", ")}.`);
  }
  if (missingItems.length && recommendation !== "ACCEPT") {
    reasons.push(`Missing: ${missingItems.map((i) => i.label.toLowerCase()).join(", ")}.`);
  }
  if (pastDue) {
    reasons.push("The evidence deadline has passed; Shopify will no longer accept a response.");
  }

  return { score, recommendation, reasons, checklist };
}
