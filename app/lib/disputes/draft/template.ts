// Deterministic evidence writer. Used on the Free plan, when no Anthropic key
// is configured, and as the fallback when the model call fails. It fills the
// same fields the AI drafter does, from the same facts, in plain sentences.
//
// The letter follows the shape bank analysts read fastest: a short summary,
// numbered facts with dates and amounts, then the request. Every sentence is
// built from a value in the evidence pack; when a value is missing the
// sentence is left out rather than guessed. Things only the merchant knows
// (customer emails, return dates) go into notes for the merchant, unless the
// merchant wrote them on the dispute page: those go into the letter, as
// written, under "Our records of contact with the customer:".
//
// Shopify's fraud analysis and staff comments on the order timeline only
// feed the score. Neither is ever written into anything sent to the bank.

import {
  accountAgeDays,
  avsMatch,
  cvvMatch,
  deliveredAtOf,
  deliveredScan,
  earlierOrderList,
  formatDate,
  formatMoney,
  fullyRefunded,
  isDelivered,
  journeySentence,
  reasonLabel,
  refundedCents,
  sameAddress,
  visaCe3,
} from "../evidence";
import { policyText } from "../../shopify/normalize";
import type { Address, Assessment, DisputeReason, EvidenceFields, OrderSnapshot, RemoteDispute } from "../types";

// Shopify Payments evidence text fields. The admin form uses the same caps
// (DisputeView maxLength), so a draft never arrives longer than the merchant
// could type it.
export const FIELD_LIMIT = 2000;
export const LETTER_LIMIT = 4500;
/** Longest merchant evidence note the dispute page accepts (and the letter carries). */
export const NOTES_LIMIT = 2000;
/** Heading the merchant's own notes go under in the letter. */
export const NOTES_HEADING = "Our records of contact with the customer:";
/** Longest single fact line before it is clipped, so one huge title can't crowd out the rest. */
const FACT_LIMIT = 600;
const MAX_NOTES = 4;

export function clip(text: string, limit = FIELD_LIMIT): string {
  const t = text.trim();
  if (t.length <= limit) return t;
  let cut = t.slice(0, limit - 1);
  // Never leave half of a surrogate pair (an emoji cut in two).
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  // Back up to the last word break, but not so far that a long URL or
  // unspaced text (CJK) loses most of the field.
  const lastBreak = cut.search(/\s\S*$/);
  if (lastBreak > 0 && cut.length - lastBreak <= 40) cut = cut.slice(0, lastBreak);
  return cut.trimEnd() + "…";
}

export interface DraftContext {
  dispute: RemoteDispute;
  snapshot: OrderSnapshot;
  assessment: Assessment;
  shopName: string;
  supportEmail?: string | null;
  /** The merchant's own notes on this dispute; they go into the letter as written. */
  merchantNotes?: string | null;
}

const FRAUD_REASONS: DisputeReason[] = ["FRAUDULENT", "UNRECOGNIZED", "DEBIT_NOT_AUTHORIZED"];
/** Reasons with their own checklist in evidence.ts; the rest use the general one. */
const SPECIFIC_REASONS: DisputeReason[] = [
  ...FRAUD_REASONS,
  "PRODUCT_NOT_RECEIVED",
  "PRODUCT_UNACCEPTABLE",
  "CREDIT_NOT_PROCESSED",
  "SUBSCRIPTION_CANCELLED",
  "DUPLICATE",
];
// Reasons without their own checklist (GENERAL, CUSTOMER_INITIATED, the bank
// debit reasons) are scored on AVS/CVV and the refund policy, so they get the
// activity log and the refund policy too.
function generalLike(reason: DisputeReason): boolean {
  return !SPECIFIC_REASONS.includes(reason);
}
function wantsActivityLog(reason: DisputeReason): boolean {
  return FRAUD_REASONS.includes(reason) || generalLike(reason);
}
function wantsRefundPolicy(reason: DisputeReason): boolean {
  return generalLike(reason) || ["PRODUCT_UNACCEPTABLE", "CREDIT_NOT_PROCESSED", "SUBSCRIPTION_CANCELLED"].includes(reason);
}

// --- small helpers -----------------------------------------------------------

/**
 * Shopify stores policy bodies as HTML; the bank gets plain text. normalize.ts
 * already strips new snapshots, but snapshots saved before that still hold HTML.
 */
export function plainText(html: string | null | undefined): string {
  return html ? policyText(html) : "";
}

function money(ctx: DraftContext, cents: number, currency = ctx.snapshot.currencyCode): string {
  return formatMoney(cents, currency || ctx.dispute.currencyCode || "USD");
}

function disputedAmount(ctx: DraftContext): string {
  return formatMoney(ctx.dispute.amountCents, ctx.dispute.currencyCode || ctx.snapshot.currencyCode || "USD");
}

/** Customer's name from the account, else the billing address. Null when neither has one. */
function customerName(s: OrderSnapshot): string | null {
  const fromAccount = [s.customer?.firstName, s.customer?.lastName].map((n) => n?.trim()).filter(Boolean).join(" ");
  if (fromAccount) return fromAccount;
  return s.billingAddress?.name?.trim() || null;
}

export function addressLine(a: Address | null | undefined): string | null {
  if (!a) return null;
  const cityLine = [a.city, a.provinceCode ?? a.province].filter(Boolean).join(", ");
  const parts = [a.address1, a.address2, [cityLine, a.zip].filter(Boolean).join(" "), a.countryCode ?? a.country]
    .map((p) => (p ?? "").trim())
    .filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function itemsSentence(s: OrderSnapshot): string | null {
  if (!s.lineItems.length) return null;
  const shown = s.lineItems.slice(0, 5).map((li) => {
    const variant = li.variantTitle ? ` (${li.variantTitle})` : "";
    const sku = li.sku ? `, SKU ${li.sku}` : "";
    return `${li.quantity} × ${li.title}${variant}${sku}`;
  });
  const more = s.lineItems.length > 5 ? `, and ${s.lineItems.length - 5} more item(s)` : "";
  return shown.join("; ") + more;
}

function needsShipping(s: OrderSnapshot): boolean {
  return s.lineItems.some((li) => li.requiresShipping);
}

function activeFulfillments(s: OrderSnapshot) {
  return s.fulfillments.filter((f) => f.status !== "CANCELLED");
}

function deliveredFulfillment(s: OrderSnapshot) {
  return activeFulfillments(s).find(isDelivered) ?? null;
}

/** "Part of the order (1 of 2 shipments)" when not every active shipment was delivered, else null. */
function partialDelivery(s: OrderSnapshot): string | null {
  const active = activeFulfillments(s);
  const delivered = active.filter(isDelivered).length;
  if (!delivered || delivered === active.length) return null;
  return `Part of the order (${delivered} of ${active.length} shipments)`;
}

const totalRefunded = refundedCents;

/** " on Jul 5, 2026", or "" when the date is missing: never "on unknown date". */
function onDate(iso: string | null | undefined): string {
  return iso ? ` on ${formatDate(iso)}` : "";
}

type RefundState = "none" | "full" | "partial" | "other";
/** Partial/full only when the refund and dispute are in the same currency. */
function refundState(ctx: DraftContext): RefundState {
  const s = ctx.snapshot;
  const refunded = totalRefunded(s);
  if (refunded <= 0) return "none";
  if (fullyRefunded(s, ctx.dispute)) return "full";
  return s.currencyCode === ctx.dispute.currencyCode ? "partial" : "other";
}

function lastRefundDate(s: OrderSnapshot): string | null {
  const dated = s.refunds.map((r) => r.createdAt).filter(Boolean).sort();
  return dated.length ? dated[dated.length - 1] : null;
}

function daysBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  if (!fromIso || !toIso) return null;
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 86_400_000);
}

function carrierName(f: { trackingCompany: string | null }): string {
  return f.trackingCompany?.trim() || "the carrier";
}

function listJoin(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function isInquiry(ctx: DraftContext): boolean {
  return ctx.dispute.type === "INQUIRY";
}

function hasRefundPolicyField(ctx: DraftContext): boolean {
  return Boolean(plainText(ctx.snapshot.policies.refund)) && wantsRefundPolicy(ctx.dispute.reason);
}

function hasCancellationPolicyField(ctx: DraftContext): boolean {
  return Boolean(plainText(ctx.snapshot.policies.terms)) && ctx.dispute.reason === "SUBSCRIPTION_CANCELLED";
}

// --- facts -------------------------------------------------------------------
// Each returns one sentence built only from pack values, or null.

function orderFact(ctx: DraftContext): string {
  const s = ctx.snapshot;
  const who = customerName(s);
  const email = s.customer?.email;
  const by = who ? ` by ${who}${email ? ` (${email})` : ""}` : email ? ` by ${email}` : "";
  const items = itemsSentence(s);
  const channel = s.sourceName && s.sourceName !== "web" ? ` through ${s.sourceName}` : " on our online store";
  return `Order ${s.orderName} was placed${channel}${by} on ${formatDate(s.createdAt)}${items ? ` for ${items}` : ""}. Order total: ${money(ctx, s.totalCents)}.`;
}

function paymentFact(ctx: DraftContext): string | null {
  const p = ctx.snapshot.payment;
  const parts: string[] = [];
  if (p.cardBrand || p.last4) {
    parts.push(`Paid with ${p.cardBrand ?? "a card"}${p.last4 ? ` ending ${p.last4}` : ""}.`);
  }
  const avs = avsMatch(p.avsResultCode);
  if (avs === "full") parts.push(`The card issuer's address check matched the billing street address and postal code (AVS ${p.avsResultCode}).`);
  else if (avs === "partial") parts.push(`The card issuer's address check matched part of the billing address (AVS ${p.avsResultCode}).`);
  const cvv = cvvMatch(p.cvvResultCode);
  if (cvv === "match") parts.push(`The card's security code was entered correctly (CVV ${p.cvvResultCode}).`);
  return parts.length ? parts.join(" ") : null;
}

function ipFact(ctx: DraftContext): string | null {
  const ip = ctx.snapshot.payment.browserIp;
  return ip ? `The order was placed from IP address ${ip}.` : null;
}

function addressMatchFact(ctx: DraftContext): string | null {
  const s = ctx.snapshot;
  if (!needsShipping(s) || !sameAddress(s.shippingAddress, s.billingAddress)) return null;
  const verified = avsMatch(s.payment.avsResultCode) === "full" ? ", which the card issuer verified" : "";
  // "Shipped" only when something did; otherwise it's the address on the order.
  return activeFulfillments(s).length
    ? `The order shipped to the cardholder's billing address${verified}.`
    : `The shipping address on the order is the cardholder's billing address${verified}.`;
}

/** The completed fulfillment of an order with nothing to ship (download, code, gift card). */
function digitalFulfillment(s: OrderSnapshot) {
  return activeFulfillments(s).find((f) => f.status === "SUCCESS") ?? null;
}

/** "Fulfilled digitally on Jul 2, 2026 (gift card issued)" from the pack, or null. */
function digitalDeliveryFact(s: OrderSnapshot): string | null {
  const done = digitalFulfillment(s);
  if (!done?.createdAt) return null;
  const giftCard = s.lineItems.some((li) => li.isGiftCard) ? " (gift card issued)" : "";
  return `Nothing on the order required shipping; it was fulfilled and delivered digitally on ${formatDate(done.createdAt)}${giftCard}.`;
}

/** The carrier's last scan of a given status on a fulfillment, if the pack has scan events. */
function lastScan(f: OrderSnapshot["fulfillments"][number], status: string) {
  return [...(f.events ?? [])].reverse().find((e) => e.status === status) ?? null;
}

/** Shipment and delivery sentences, one per active fulfillment (max 3). */
function shipmentFacts(ctx: DraftContext): string[] {
  const s = ctx.snapshot;
  if (!needsShipping(s)) {
    if (!s.lineItems.length) return [];
    return [digitalDeliveryFact(s) ?? "The order contains no items that need shipping (digital goods or services)."];
  }
  const out: string[] = [];
  const where = addressLine(s.shippingAddress);
  for (const f of activeFulfillments(s).slice(0, 3)) {
    const tracking = f.trackingNumber ? `, tracking number ${f.trackingNumber}` : "";
    const via = f.trackingCompany || f.trackingNumber ? ` via ${carrierName(f)}${tracking}` : "";
    const link = f.trackingUrl ? ` (${f.trackingUrl})` : "";
    out.push(`Shipped${onDate(f.createdAt)}${via}${link}.`);
    if (isDelivered(f)) {
      // Only the carrier's delivery date (its delivered scan, else Shopify's
      // delivery date), never the ship date standing in for it.
      const when = onDate(deliveredAtOf(f));
      const place = deliveredScan(f)?.location?.trim();
      const at = place ? ` in ${place}` : "";
      out.push(`${capitalize(carrierName(f))} recorded the package as delivered${at}${when}${where ? ` to ${where}` : ""}.`);
      continue;
    }
    const attempted = lastScan(f, "ATTEMPTED_DELIVERY");
    if (attempted?.happenedAt) {
      const place = attempted.location?.trim();
      out.push(`${capitalize(carrierName(f))} attempted delivery on ${formatDate(attempted.happenedAt)}${place ? ` in ${place}` : ""}.`);
    } else if (lastScan(f, "OUT_FOR_DELIVERY")?.happenedAt) {
      out.push(`${capitalize(carrierName(f))} recorded the package as out for delivery on ${formatDate(lastScan(f, "OUT_FOR_DELIVERY")!.happenedAt)}.`);
    } else if (f.displayStatus === "IN_TRANSIT" || f.displayStatus === "OUT_FOR_DELIVERY") {
      out.push(`${capitalize(carrierName(f))} shows the package as ${f.displayStatus === "IN_TRANSIT" ? "in transit" : "out for delivery"}.`);
    }
  }
  return out;
}

/**
 * Earlier orders that were paid, fulfilled and never disputed, when the pack
 * counted them. When some earlier order was disputed we say nothing about
 * history rather than a half-truth.
 */
function undisputedHistory(s: OrderSnapshot): { count: number; firstOrderAt: string | null } | null {
  const h = s.customerHistory;
  if (!h || h.priorGoodOrders < 1 || h.priorDisputed > 0) return null;
  return { count: h.priorGoodOrders, firstOrderAt: h.firstOrderAt };
}

function historyFact(ctx: DraftContext): string | null {
  const s = ctx.snapshot;
  if (s.customerHistory) {
    const good = undisputedHistory(s);
    if (!good) return null;
    const first = good.firstOrderAt ? `, the first on ${formatDate(good.firstOrderAt)}` : "";
    return `The same customer account has ${good.count} earlier paid and fulfilled order(s) with us, none of them disputed${first}.`;
  }
  const c = s.customer;
  if (!c || c.ordersCount < 2) return null;
  const since = c.createdAt ? ` since ${formatDate(c.createdAt)}` : "";
  return `The same customer account has ${c.ordersCount} orders in total (${c.ordersCount - 1} besides this one), with ${money(ctx, c.totalSpentCents)} spent${since}.`;
}

/** Account opened at least 30 days before the order: a sign of a real, established customer. */
function accountAgeFact(ctx: DraftContext): string | null {
  const s = ctx.snapshot;
  const days = accountAgeDays(s);
  if (days === null || days < 30 || !s.customer?.createdAt) return null;
  return `The customer account was opened on ${formatDate(s.customer.createdAt)}, ${days} days before this order.`;
}

/** How the customer reached the store (Shopify's customer journey), when the pack has it. */
function journeyFact(ctx: DraftContext): string | null {
  return journeySentence(ctx.snapshot);
}

function editedFact(ctx: DraftContext): string | null {
  const s = ctx.snapshot;
  if (!s.edited) return null;
  return `Shopify records that order ${s.orderName} was edited after it was placed. A second charge on the same order can come from that edit rather than a repeat of the original payment.`;
}

/** Returns on the order, only when the pack read them (undefined means "not read", never "none"). */
function returnFact(ctx: DraftContext): string | null {
  const s = ctx.snapshot;
  const returns = s.returns;
  if (!returns) return null;
  if (!returns.length) return `Shopify shows no return requested on order ${s.orderName}; the customer never started one.`;
  const named = (r: (typeof returns)[number]) => (r.name ? `Return ${r.name}` : "A return");
  const open = returns.find((r) => r.status === "REQUESTED" || r.status === "OPEN");
  if (open) return `${named(open)} was requested${onDate(open.createdAt)} and is still in progress.`;
  const closed = returns.find((r) => r.status === "CLOSED");
  if (closed) return `${named(closed)} was received and closed${onDate(closed.closedAt)}.`;
  const declined = returns.find((r) => r.status === "DECLINED");
  if (declined) return `${named(declined)} was requested${onDate(declined.createdAt)} and declined.`;
  return null;
}

function refundFact(ctx: DraftContext): string {
  const s = ctx.snapshot;
  const state = refundState(ctx);
  if (state === "none") return `Shopify shows no refund issued on order ${s.orderName}.`;
  const paid = s.refunds.filter((r) => r.amountCents > 0);
  const list = paid.slice(0, 5).map((r) => `${money(ctx, r.amountCents)}${onDate(r.createdAt)}`);
  const total = paid.length > 1 ? ` (total ${money(ctx, totalRefunded(s))})` : "";
  const kind = state === "partial" ? "Partial refund" : "Refund";
  const remaining =
    state === "partial" ? ` The remaining ${money(ctx, ctx.dispute.amountCents - totalRefunded(s))} of the disputed amount was not refunded.` : "";
  return `${kind}${paid.length > 1 ? "s" : ""} issued on order ${s.orderName}: ${list.join("; ")}${total}.${remaining}`;
}

function disputeOpenedFact(ctx: DraftContext): string | null {
  const d = ctx.dispute;
  if (!d.initiatedAt) return null;
  const delivered = deliveredFulfillment(ctx.snapshot);
  // Same delivery date as the shipment facts: the carrier's delivered scan first.
  const afterDelivery = daysBetween(delivered ? deliveredAtOf(delivered) : null, d.initiatedAt);
  const afterOrder = daysBetween(ctx.snapshot.createdAt, d.initiatedAt);
  const gap =
    afterDelivery !== null
      ? `, ${afterDelivery} day${afterDelivery === 1 ? "" : "s"} after delivery`
      : afterOrder !== null
        ? `, ${afterOrder} day${afterOrder === 1 ? "" : "s"} after the order`
        : "";
  return `The cardholder opened this ${isInquiry(ctx) ? "inquiry" : "dispute"} on ${formatDate(d.initiatedAt)}${gap}.`;
}

function refundPolicyFact(ctx: DraftContext): string | null {
  if (!hasRefundPolicyField(ctx)) return null;
  return "Our refund policy applies to this order. The full text is in the refund policy field of this response.";
}

function termsFact(ctx: DraftContext): string | null {
  if (!hasCancellationPolicyField(ctx)) return null;
  return "Our terms of service, including the cancellation terms, apply to this order. The full text is in the cancellation policy field of this response.";
}

function shippingPolicyFact(ctx: DraftContext): string | null {
  const text = plainText(ctx.snapshot.policies.shipping);
  if (!text) return null;
  return `Our published shipping policy says: "${clip(text.replace(/\s*\n+\s*/g, " "), 300)}"`;
}

// --- summary and request per reason ------------------------------------------

function summary(ctx: DraftContext): string {
  const { dispute: d, snapshot: s, shopName } = ctx;
  const amount = disputedAmount(ctx);
  const opener = isInquiry(ctx)
    ? `${shopName} is responding to the ${amount} inquiry on order ${s.orderName} (reason: ${reasonLabel(d.reason)}).`
    : `${shopName} disputes the ${amount} chargeback on order ${s.orderName} (reason: ${reasonLabel(d.reason)}).`;

  const delivered = deliveredFulfillment(s);
  const tracked = activeFulfillments(s).find((f) => f.trackingNumber) ?? null;
  const refunded = totalRefunded(s);
  const refund = refundState(ctx);
  const partial = partialDelivery(s);
  const firstActive = activeFulfillments(s)[0] ?? null;
  let point: string | null = null;

  switch (d.reason) {
    case "PRODUCT_NOT_RECEIVED":
      if (s.lineItems.length && !needsShipping(s)) {
        const done = digitalFulfillment(s);
        point = done?.createdAt
          ? `The order was for items that do not ship (digital goods or services), and it was fulfilled digitally on ${formatDate(done.createdAt)}.`
          : "The order was for items that do not ship (digital goods or services).";
      } else if (delivered) {
        const tn = delivered.trackingNumber ? ` (tracking ${delivered.trackingNumber})` : "";
        const when = onDate(deliveredAtOf(delivered));
        const where = addressLine(s.shippingAddress) ? " to the cardholder's shipping address" : "";
        point = partial
          ? `${partial} was recorded as delivered by ${carrierName(delivered)}${tn}${where}${when}.`
          : `${capitalize(carrierName(delivered))}${tn} recorded the order as delivered${where}${when}.`;
      } else if (tracked) {
        point = `The order shipped${onDate(tracked.createdAt)} via ${carrierName(tracked)} with tracking number ${tracked.trackingNumber}.`;
      } else if (firstActive?.createdAt) {
        point = `The order was fulfilled on ${formatDate(firstActive.createdAt)}.`;
      }
      break;
    case "FRAUDULENT":
    case "UNRECOGNIZED":
    case "DEBIT_NOT_AUTHORIZED": {
      const signals: string[] = [];
      if (avsMatch(s.payment.avsResultCode) === "full") signals.push("the card issuer matched the billing address");
      if (cvvMatch(s.payment.cvvResultCode) === "match") signals.push("the correct security code was entered");
      if (addressMatchFact(ctx)) {
        signals.push(activeFulfillments(s).length ? "the order shipped to the billing address" : "the shipping address is the billing address");
      }
      const good = undisputedHistory(s);
      if (good) signals.push(`the same customer account has ${good.count} earlier undisputed order(s) with us`);
      else if (!s.customerHistory && s.customer && s.customer.ordersCount > 1) {
        signals.push(`the same customer account has ${s.customer.ordersCount - 1} other order(s) with us`);
      }
      if (signals.length) {
        point = `The facts below show the cardholder made this purchase: ${listJoin(signals)}.`;
      } else {
        point = "The order and payment details below show who placed this order.";
      }
      if (d.reason === "UNRECOGNIZED") point = `This charge is from ${shopName} for order ${s.orderName}. ${point}`;
      break;
    }
    case "PRODUCT_UNACCEPTABLE":
      point = delivered
        ? `${partial ?? "The order"} was delivered${onDate(deliveredAtOf(delivered))}${refunded > 0 ? "" : ", and Shopify shows no refund on it"}.`
        : refunded > 0
          ? null
          : "Shopify shows no refund on this order.";
      if (hasRefundPolicyField(ctx)) point = `${point ? `${point} ` : ""}Our refund policy, included in this response, sets out how to return an item.`;
      break;
    case "CREDIT_NOT_PROCESSED":
      if (refund === "full") {
        point = `A refund of ${money(ctx, refunded)} was already issued${onDate(lastRefundDate(s))}, covering the disputed amount.`;
      } else if (refund === "partial") {
        point = `A partial refund of ${money(ctx, refunded)} was issued${onDate(lastRefundDate(s))}.`;
      } else if (refund === "other") {
        point = `A refund of ${money(ctx, refunded)} was issued${onDate(lastRefundDate(s))}.`;
      } else {
        point = `Shopify shows no refund on this order${hasRefundPolicyField(ctx) ? "; our refund policy, included in this response, sets out when one is due" : ""}.`;
      }
      break;
    case "SUBSCRIPTION_CANCELLED":
      point = `The charge is for order ${s.orderName}, placed on ${formatDate(s.createdAt)}${hasCancellationPolicyField(ctx) ? " under the cancellation terms included in this response" : ""}.`;
      break;
    case "DUPLICATE":
      point = `This charge is for order ${s.orderName} only, placed on ${formatDate(s.createdAt)} for ${money(ctx, s.totalCents)}.`;
      if (s.edited) point += " The order was edited after it was placed, which can produce a second charge on the same order.";
      break;
    default:
      if (delivered) {
        point = `${partial ?? "The order"} was delivered${onDate(deliveredAtOf(delivered))}.`;
      } else if (firstActive?.createdAt) {
        point = `The order was fulfilled on ${formatDate(firstActive.createdAt)}.`;
      }
  }
  // A refund that covers the charge is decisive whatever the reason code;
  // CREDIT_NOT_PROCESSED says it above. Partial refunds are in the facts.
  if (refund === "full" && d.reason !== "CREDIT_NOT_PROCESSED") {
    const covered = `A refund of ${money(ctx, refunded)} covering the disputed amount was already issued${onDate(lastRefundDate(s))}.`;
    point = point ? `${point} ${covered}` : covered;
  }
  return point ? `${opener} ${point}` : opener;
}

function request(ctx: DraftContext): string {
  const amount = disputedAmount(ctx);
  if (isInquiry(ctx)) {
    return "We ask that this inquiry be closed without a chargeback.";
  }
  if (refundState(ctx) === "full") {
    return `The cardholder has already been refunded, so we ask that the chargeback be reversed and ${amount} returned to ${ctx.shopName} to avoid a double refund.`;
  }
  return `We ask that the chargeback be reversed and ${amount} returned to ${ctx.shopName}.`;
}

/** The numbered facts for this dispute's reason, strongest first. Exported for the AI prompt and tests. */
export function draftFacts(ctx: DraftContext): string[] {
  const order = orderFact(ctx);
  const shipments = shipmentFacts(ctx);
  let facts: (string | null)[];
  switch (ctx.dispute.reason) {
    case "PRODUCT_NOT_RECEIVED":
      facts = [order, ...shipments, addressMatchFact(ctx), historyFact(ctx), shippingPolicyFact(ctx), disputeOpenedFact(ctx)];
      break;
    case "FRAUDULENT":
    case "UNRECOGNIZED":
    case "DEBIT_NOT_AUTHORIZED":
      facts = [
        order,
        paymentFact(ctx),
        addressMatchFact(ctx),
        ipFact(ctx),
        historyFact(ctx),
        accountAgeFact(ctx),
        journeyFact(ctx),
        ...shipments,
        disputeOpenedFact(ctx),
      ];
      break;
    case "PRODUCT_UNACCEPTABLE":
      facts = [order, ...shipments, refundPolicyFact(ctx), returnFact(ctx), refundFact(ctx), historyFact(ctx), disputeOpenedFact(ctx)];
      break;
    case "CREDIT_NOT_PROCESSED":
      facts = [order, refundFact(ctx), returnFact(ctx), refundPolicyFact(ctx), ...shipments, disputeOpenedFact(ctx)];
      break;
    case "SUBSCRIPTION_CANCELLED":
      facts = [order, termsFact(ctx), refundPolicyFact(ctx), historyFact(ctx), accountAgeFact(ctx), ...shipments, refundFact(ctx), disputeOpenedFact(ctx)];
      break;
    case "DUPLICATE":
      facts = [order, editedFact(ctx), paymentFact(ctx), historyFact(ctx), ...shipments, refundFact(ctx)];
      break;
    default:
      facts = [order, ...shipments, paymentFact(ctx), historyFact(ctx), accountAgeFact(ctx), refundPolicyFact(ctx), refundFact(ctx), disputeOpenedFact(ctx)];
  }
  // A refund matters whatever the reason: name it even where the reason's list
  // leaves the refund record out.
  const refund = refundFact(ctx);
  if (refundState(ctx) !== "none" && !facts.includes(refund)) facts.splice(1, 0, refund);
  return facts.filter((f): f is string => Boolean(f && f.trim())).map((f) => clip(f, FACT_LIMIT));
}

/**
 * Visa Compelling Evidence 3.0, only when the pack shows two or more
 * qualifying earlier orders. It names them and states only what the pack
 * shows (same customer account, IP address and shipping address, undisputed);
 * whether the same card paid for them is left to the issuer, who can see it.
 */
export function visaCe3Paragraph(ctx: DraftContext): string | null {
  const ce3 = visaCe3(ctx.dispute, ctx.snapshot);
  if (!ce3?.eligible || isInquiry(ctx)) return null;
  const n = ce3.qualifying.length;
  const ip = ctx.snapshot.payment.browserIp;
  return (
    `Visa Compelling Evidence 3.0: the same customer account placed ${n} earlier orders with us between 120 and 365 days before this dispute ` +
    `(${earlierOrderList(ce3.qualifying, 5)}${n > 5 ? `, and ${n - 5} more` : ""}). They were paid, fulfilled and never disputed. ` +
    `Each was placed from the same IP address as this order${ip ? ` (${ip})` : ""} and shipped to the same address. ` +
    "We ask that this dispute be reviewed under Visa's Compelling Evidence 3.0 rules."
  );
}

/** The merchant's notes, normalized and capped at what the dispute page accepts. Null when empty. */
export function merchantNotesText(ctx: DraftContext): string | null {
  const notes = ctx.merchantNotes?.replace(/\r\n/g, "\n").trim();
  return notes ? clip(notes, NOTES_LIMIT) : null;
}

function letter(ctx: DraftContext): string {
  const head = clip(summary(ctx), 1000);
  const tail = [request(ctx), ctx.supportEmail ? `Questions about this response can be sent to ${ctx.supportEmail}.` : null]
    .filter(Boolean)
    .join("\n");
  const facts = draftFacts(ctx);
  const ce3 = visaCe3Paragraph(ctx);
  const fullNotes = merchantNotesText(ctx);
  const build = (n: number, notes: string | null) =>
    [
      head,
      n ? `Facts:\n${facts.slice(0, n).map((f, i) => `${i + 1}. ${f}`).join("\n")}` : null,
      ce3,
      notes ? `${NOTES_HEADING}\n${notes}` : null,
      tail,
    ]
      .filter(Boolean)
      .join("\n\n");
  // Over the limit, cut in this order: the weakest (last) facts, then the
  // merchant's notes, and never the request. Notes are what the bank can't
  // get anywhere else, so they outlast every fact but none of the request.
  let n = facts.length;
  while (n > 0 && build(n, fullNotes).length > LETTER_LIMIT) n--;
  let notes = fullNotes;
  if (notes && build(n, notes).length > LETTER_LIMIT) {
    const room = LETTER_LIMIT - build(n, null).length - NOTES_HEADING.length - 3;
    notes = room >= 200 ? clip(notes, room) : null;
  }
  return clip(build(n, notes), LETTER_LIMIT);
}

// --- other fields ------------------------------------------------------------

export function accessActivityLog(s: OrderSnapshot): string {
  const lines: string[] = [];
  lines.push(`Order ${s.orderName} placed ${formatDate(s.createdAt)} through ${s.sourceName && s.sourceName !== "web" ? s.sourceName : "the online store"}.`);
  if (s.customer?.email) lines.push(`Customer email on the order: ${s.customer.email}.`);
  if (s.payment.browserIp) lines.push(`Purchase IP address: ${s.payment.browserIp}.`);
  const avs = avsMatch(s.payment.avsResultCode);
  if (avs !== "unknown") {
    lines.push(
      `AVS result ${s.payment.avsResultCode}: ${avs === "full" ? "street address and postal code matched" : avs === "partial" ? "partial address match" : "no match"}.`,
    );
  }
  const cvv = cvvMatch(s.payment.cvvResultCode);
  if (cvv !== "unknown") lines.push(`CVV result ${s.payment.cvvResultCode}: ${cvv === "match" ? "matched" : "did not match"}.`);
  if (s.payment.cardBrand || s.payment.last4) {
    lines.push(`Card: ${s.payment.cardBrand ?? "card"}${s.payment.last4 ? ` ending ${s.payment.last4}` : ""}.`);
  }
  if (needsShipping(s) && sameAddress(s.shippingAddress, s.billingAddress)) {
    lines.push("Shipping address is the same as the billing address.");
  }
  const delivered = deliveredFulfillment(s);
  if (delivered) {
    const at = deliveredAtOf(delivered);
    const place = deliveredScan(delivered)?.location?.trim();
    lines.push(
      `Delivered${at ? ` ${formatDate(at)}` : ""}${place ? ` in ${place}` : ""} by ${carrierName(delivered)}${delivered.trackingNumber ? `, tracking ${delivered.trackingNumber}` : ""}.`,
    );
  } else if (!needsShipping(s)) {
    const digital = digitalDeliveryFact(s);
    if (digital) lines.push(digital);
  }
  const journey = journeySentence(s);
  if (journey) lines.push(journey);
  const good = undisputedHistory(s);
  if (good) {
    lines.push(
      `The customer account has ${good.count} earlier paid and fulfilled order(s) with no disputes${good.firstOrderAt ? `, the first on ${formatDate(good.firstOrderAt)}` : ""}.`,
    );
  } else if (!s.customerHistory && s.customer && s.customer.ordersCount > 1) {
    const since = s.customer.createdAt ? ` since ${formatDate(s.customer.createdAt)}` : "";
    lines.push(
      `The customer account has ${s.customer.ordersCount} orders${since}, totalling ${formatMoney(s.customer.totalSpentCents, s.currencyCode)}.`,
    );
  }
  const age = accountAgeDays(s);
  if (age !== null && age >= 30 && s.customer?.createdAt) {
    lines.push(`Customer account opened ${formatDate(s.customer.createdAt)}, ${age} days before this order.`);
  }
  // Shopify's fraud analysis and staff timeline comments are internal: they
  // feed the score and are never written here.
  return lines.join("\n");
}

function refundRefusal(ctx: DraftContext): string {
  const s = ctx.snapshot;
  const refunded = totalRefunded(s);
  const policyRef = hasRefundPolicyField(ctx) ? " under our refund policy (quoted in the refund policy field)" : "";
  const state = refundState(ctx);
  if (state === "full") {
    return `A refund of ${money(ctx, refunded)} was issued${onDate(lastRefundDate(s))} for order ${s.orderName}. It covers the disputed amount, so the cardholder has already received their money back. Card refunds can take several business days to appear on a statement.`;
  }
  if (state === "other") {
    return `A refund of ${money(ctx, refunded)} was issued${onDate(lastRefundDate(s))} for order ${s.orderName}.`;
  }
  if (state === "partial") {
    const remaining = Math.max(0, ctx.dispute.amountCents - refunded);
    return `A partial refund of ${money(ctx, refunded)} was issued${onDate(lastRefundDate(s))} for order ${s.orderName}. The remaining ${money(ctx, remaining)} was not refunded${policyRef}.`;
  }
  const policy = hasRefundPolicyField(ctx)
    ? " Our refund policy, quoted in the refund policy field, sets out when a refund is due."
    : "";
  const declined = s.returns?.find((r) => r.status === "DECLINED");
  const open = s.returns?.find((r) => r.status === "REQUESTED" || r.status === "OPEN");
  if (open) {
    return `A return${open.name ? ` (${open.name})` : ""} is in progress on order ${s.orderName}${onDate(open.createdAt) ? `, requested${onDate(open.createdAt)}` : ""}. Shopify shows no refund issued yet.${policy}`;
  }
  if (declined) {
    return `The customer's return request${declined.name ? ` (${declined.name})` : ""} was declined. Shopify shows no refund issued on order ${s.orderName}.${policy}`;
  }
  if (s.returns && s.returns.length === 0) {
    return `Shopify shows no refund issued on order ${s.orderName}, and the customer never requested a return.${policy}`;
  }
  return `Shopify shows no refund issued on order ${s.orderName}.${policy}`;
}

function cancellationRebuttal(ctx: DraftContext): string {
  const s = ctx.snapshot;
  const parts: string[] = [
    `Order ${s.orderName} was placed on ${formatDate(s.createdAt)} and charged ${money(ctx, s.totalCents)}${hasCancellationPolicyField(ctx) ? " under the terms quoted in the cancellation policy field" : ""}.`,
  ];
  const delivered = deliveredFulfillment(s);
  if (delivered) parts.push(`It was delivered${onDate(deliveredAtOf(delivered))}.`);
  parts.push(refundFact(ctx));
  const history = historyFact(ctx);
  if (history) parts.push(history);
  return parts.join(" ");
}

/**
 * Things only the merchant can add. Shown above the draft ("Before you submit"),
 * never sent to the bank.
 */
export function templateNotes(ctx: DraftContext): string[] {
  const { dispute: d, snapshot: s } = ctx;
  const notes: string[] = [];
  const delivered = deliveredFulfillment(s);
  // Once the merchant has written notes on the dispute page, don't ask again
  // for customer contact; it's already in the letter.
  const wroteNotes = Boolean(merchantNotesText(ctx));
  const contactNote = (text: string) => {
    if (!wroteNotes) notes.push(text);
  };
  switch (d.reason) {
    case "PRODUCT_NOT_RECEIVED":
      if (needsShipping(s) && !delivered) notes.push("The carrier has not confirmed delivery. If you have a delivery photo, signature or carrier confirmation, add it.");
      else notes.push("If the carrier has a delivery photo or signature, add it; it is the strongest proof for this reason.");
      if (s.shippingAddress && s.billingAddress && !sameAddress(s.shippingAddress, s.billingAddress)) {
        notes.push("The shipping address differs from the billing address. If the customer chose or confirmed it (for example a gift), say so.");
      }
      break;
    case "FRAUDULENT":
    case "UNRECOGNIZED":
    case "DEBIT_NOT_AUTHORIZED":
      // With counted history the letter already says whether earlier orders were disputed.
      if (!s.customerHistory && s.customer && s.customer.ordersCount > 1) {
        notes.push("If none of this customer's earlier orders were disputed, add that to the letter; banks weigh undisputed past orders heavily.");
      }
      contactNote("If the customer contacted you after buying (tracking questions, support emails), add the dates in your notes for the bank; it shows they knew about the order.");
      break;
    case "PRODUCT_UNACCEPTABLE":
      notes.push("Add the product page wording or photos that match what you shipped.");
      if (!s.returns) notes.push("If the customer never asked for a return, or asked and didn't send the item back, say so with dates.");
      else if (s.returns.some((r) => r.status === "REQUESTED" || r.status === "OPEN")) {
        notes.push("A return on this order is still open. Finish it (refund or decline) before you submit.");
      }
      break;
    case "CREDIT_NOT_PROCESSED":
      if (refundState(ctx) !== "full" && !s.returns) {
        notes.push("Say whether you received a return, and when. That is the first thing the bank checks for this reason.");
      }
      break;
    case "SUBSCRIPTION_CANCELLED":
      notes.push("Add the date the customer cancelled, if they did, and any use or orders after that date. If they never cancelled, say so.");
      break;
    case "DUPLICATE":
      notes.push("Add the other order number and date the cardholder thinks is a duplicate, so the bank can see they are separate purchases.");
      break;
    default:
      contactNote("Add any emails with the customer about this order in your notes for the bank; the bank sees only what you send.");
  }
  if (wantsRefundPolicy(d.reason) && !plainText(s.policies.refund)) {
    notes.push("Your store has no refund policy in Shopify (Settings > Policies). Publishing one helps future disputes.");
  }
  if (d.reason === "SUBSCRIPTION_CANCELLED" && !plainText(s.policies.terms)) {
    notes.push("Your store has no terms of service in Shopify (Settings > Policies), so there are no cancellation terms to quote.");
  }
  return notes.slice(0, MAX_NOTES);
}

export function draftFromTemplate(ctx: DraftContext): EvidenceFields {
  const { dispute: d, snapshot: s } = ctx;
  const fields: EvidenceFields = {};

  if (s.customer?.firstName) fields.customerFirstName = s.customer.firstName;
  if (s.customer?.lastName) fields.customerLastName = s.customer.lastName;
  if (s.customer?.email) fields.customerEmailAddress = s.customer.email;
  if (s.shippingAddress && needsShipping(s)) {
    fields.shippingAddress = s.shippingAddress;
  }

  if (wantsActivityLog(d.reason)) fields.accessActivityLog = clip(accessActivityLog(s));

  if (hasRefundPolicyField(ctx)) {
    fields.refundPolicyDisclosure = clip(
      `Our refund policy:\n\n${plainText(s.policies.refund)}`,
    );
  }
  if (d.reason === "PRODUCT_UNACCEPTABLE" || d.reason === "CREDIT_NOT_PROCESSED") {
    fields.refundRefusalExplanation = clip(refundRefusal(ctx));
  }
  if (d.reason === "SUBSCRIPTION_CANCELLED") {
    if (hasCancellationPolicyField(ctx)) {
      fields.cancellationPolicyDisclosure = clip(
        `Our cancellation terms:\n\n${plainText(s.policies.terms)}`,
      );
    }
    fields.cancellationRebuttal = clip(cancellationRebuttal(ctx));
  }

  fields.uncategorizedText = letter(ctx);
  return fields;
}
