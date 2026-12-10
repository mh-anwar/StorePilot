// The evidence packet: a document the merchant uploads to Shopify's dispute
// page as a supporting file. This module turns the stored evidence pack into
// a layout-free model (cover, then sections of blocks). render.server.ts turns
// the model into a PDF; keeping them apart lets tests read the model as data.
//
// Rules, the same as the drafted letter (draft/template.ts):
// - Every value comes from the evidence pack, the latest draft, or the
//   merchant's own notes on this dispute. Nothing is guessed; a section with
//   nothing to show is left out.
// - Shopify's fraud analysis, staff comments on the order timeline, the order
//   note, checkout attributes and refund notes are internal. They never appear
//   here.
// - A dispute whose customer data was erased (redactedAt) has no packet.

import {
  avsMatch,
  cvvMatch,
  deliveredAtOf,
  deliveredScan,
  formatDate,
  formatMoney,
  isDelivered,
  journeySentence,
  reasonLabel,
  refundedCents,
  sameAddress,
} from "../evidence";
import { addressLine, clip, NOTES_LIMIT, plainText } from "../draft/template";
import type {
  Address,
  Assessment,
  DisputeReason,
  EvidenceFields,
  FulfillmentEvent,
  OrderSnapshot,
  RemoteDispute,
} from "../types";

// --- model -------------------------------------------------------------------

export type PacketBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "subheading"; text: string }
  | { kind: "facts"; rows: Array<{ label: string; value: string }> }
  | { kind: "list"; items: string[] }
  | {
      kind: "table";
      columns: Array<{ title: string; width: number; align?: "left" | "right" }>;
      rows: string[][];
    };

export type PacketSectionId =
  | "receipt"
  | "payment"
  | "delivery"
  | "history"
  | "refunds"
  | "policies"
  | "communication"
  | "letter";

export interface PacketSection {
  id: PacketSectionId;
  title: string;
  blocks: PacketBlock[];
}

export interface PacketModel {
  /** Document title, also the PDF's metadata title. */
  title: string;
  /** "evidence-1001.pdf" */
  filename: string;
  storeName: string;
  orderName: string;
  /** Letter for North American currencies, A4 for the rest. */
  pageSize: "LETTER" | "A4";
  cover: {
    heading: string;
    facts: Array<{ label: string; value: string }>;
    /** First paragraph of the response letter, when there is a draft. */
    summary: string | null;
    /** The strongest evidence, by name, with the section it is in. */
    highlights: string[];
    contents: string[];
  };
  sections: PacketSection[];
  /** Small print at the bottom of every page, before the page number. */
  footer: string;
  generatedAt: string;
}

export interface PacketInput {
  dispute: RemoteDispute;
  snapshot: OrderSnapshot | null;
  assessment: Assessment | null;
  /** Fields of the latest draft, or null when nothing was drafted yet. */
  draft: EvidenceFields | null;
  merchantNotes: string | null;
  storeName: string;
  supportEmail?: string | null;
  redactedAt: string | Date | null;
  /** When the evidence pack was read from Shopify. */
  snapshotAt?: string | Date | null;
  now?: Date;
}

export class PacketUnavailableError extends Error {
  constructor(
    message: string,
    readonly code: "redacted" | "no_pack",
  ) {
    super(message);
    this.name = "PacketUnavailableError";
  }
}

// --- limits ------------------------------------------------------------------
// Keep the file small and the pages readable whatever the pack holds.

const MAX_LINE_ITEMS = 100;
const MAX_SHIPMENTS = 10;
const MAX_EVENTS = 60;
const MAX_REFUNDS = 30;
const MAX_RETURNS = 20;
const POLICY_LIMIT = 6000;
const LETTER_FIELD_LIMIT = 6000;
const SUMMARY_LIMIT = 700;
const CELL_LIMIT = 300;

// --- helpers -----------------------------------------------------------------

const FRAUD_REASONS: DisputeReason[] = ["FRAUDULENT", "UNRECOGNIZED", "DEBIT_NOT_AUTHORIZED"];

function text(value: string | null | undefined, limit = CELL_LIMIT): string {
  return clip((value ?? "").replace(/\s+/g, " "), limit);
}

function has(value: string | null | undefined): value is string {
  return Boolean(value && value.trim());
}

function money(cents: number, currency: string): string {
  try {
    return formatMoney(cents, currency || "USD");
  } catch {
    // Unknown currency code: show the number and the code rather than fail.
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function isoOf(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "Jul 5, 2026, 2:14 PM UTC", or "unknown date". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "unknown date";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown date";
  const day = formatDate(iso);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return `${day}, ${time} UTC`;
}

function words(code: string | null | undefined): string {
  const t = (code ?? "").trim().toLowerCase().replace(/_/g, " ");
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

/** "#1001" → "1001"; anything outside [A-Za-z0-9._-] dropped. */
export function packetFilename(orderName: string | null | undefined, fallback: string): string {
  const safe = (orderName ?? "").replace(/[^A-Za-z0-9._-]+/g, "").replace(/^[.-]+/, "").slice(0, 60);
  return `evidence-${safe || fallback}.pdf`;
}

function customerName(s: OrderSnapshot): string | null {
  const fromAccount = [s.customer?.firstName, s.customer?.lastName].map((n) => n?.trim()).filter(Boolean).join(" ");
  return fromAccount || s.billingAddress?.name?.trim() || null;
}

function addressLines(a: Address | null | undefined): string | null {
  if (!a) return null;
  const line = addressLine(a);
  const name = a.name?.trim();
  if (!line) return null;
  return name ? `${name}, ${line}` : line;
}

function needsShipping(s: OrderSnapshot): boolean {
  return s.lineItems.some((li) => li.requiresShipping);
}

const AVS_WORDS: Record<string, string> = {
  Y: "Street address and postal code both matched the card issuer's records.",
  X: "Street address and postal code both matched the card issuer's records.",
  D: "Street address and postal code both matched the card issuer's records.",
  F: "Street address and postal code both matched the card issuer's records.",
  M: "Street address and postal code both matched the card issuer's records.",
  A: "Street address matched; postal code did not.",
  B: "Street address matched; postal code was not checked.",
  P: "Postal code matched; street address was not checked.",
  W: "Postal code matched; street address did not.",
  Z: "Postal code matched; street address did not.",
  N: "Neither street address nor postal code matched.",
  C: "Neither street address nor postal code matched.",
};

function avsText(code: string | null | undefined): string | null {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return null;
  if (AVS_WORDS[c]) return `${AVS_WORDS[c]} (AVS code ${c})`;
  // U, R, S, G…: the issuer did not run the check.
  return avsMatch(c) === "unknown" ? `The card issuer did not verify the address (AVS code ${c}).` : `AVS code ${c}.`;
}

function cvvText(code: string | null | undefined): string | null {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return null;
  const m = cvvMatch(c);
  if (m === "match") return `The card's security code was entered correctly (CVV code ${c}).`;
  if (m === "no_match") return `The security code did not match (CVV code ${c}).`;
  return `The security code was not checked (CVV code ${c}).`;
}

const EVENT_WORDS: Record<string, string> = {
  LABEL_PRINTED: "Label printed",
  LABEL_PURCHASED: "Label purchased",
  READY_FOR_PICKUP: "Ready for pickup",
  CONFIRMED: "Confirmed by carrier",
  IN_TRANSIT: "In transit",
  OUT_FOR_DELIVERY: "Out for delivery",
  ATTEMPTED_DELIVERY: "Delivery attempted",
  DELIVERED: "Delivered",
  PICKED_UP: "Picked up",
  FAILURE: "Delivery problem",
  CARRIER_PICKED_UP: "Picked up by carrier",
};

function eventStatus(e: FulfillmentEvent): string {
  return EVENT_WORDS[e.status] ?? words(e.status);
}

/** First paragraph of the letter (up to the first blank line). */
function firstParagraph(letter: string | null | undefined): string | null {
  const t = (letter ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) return null;
  const para = t.split(/\n\s*\n/)[0].trim();
  return para ? clip(para.replace(/\s*\n\s*/g, " "), SUMMARY_LIMIT) : null;
}

// --- sections ----------------------------------------------------------------

function receiptSection(s: OrderSnapshot, d: RemoteDispute): PacketSection | null {
  const blocks: PacketBlock[] = [];
  const facts: Array<{ label: string; value: string }> = [];
  facts.push({ label: "Order", value: text(s.orderName) });
  facts.push({ label: "Placed", value: formatDateTime(s.createdAt) });
  facts.push({
    label: "Sales channel",
    value: s.sourceName && s.sourceName !== "web" ? text(s.sourceName) : "Online store",
  });
  const who = customerName(s);
  if (who) facts.push({ label: "Customer", value: text(who) });
  const email = s.email?.trim() || s.customer?.email?.trim();
  if (email) facts.push({ label: "Email on the order", value: text(email) });
  if (has(s.financialStatus)) facts.push({ label: "Payment status", value: words(s.financialStatus) });
  if (s.discountCodes?.length) facts.push({ label: "Discount codes", value: text(s.discountCodes.join(", ")) });
  if (s.edited) facts.push({ label: "Edited after it was placed", value: "Yes" });
  if (s.cancelledAt) {
    facts.push({
      label: "Cancelled",
      value: `${formatDate(s.cancelledAt)}${has(s.cancelReason) ? ` (${words(s.cancelReason).toLowerCase()})` : ""}`,
    });
  }
  facts.push({ label: "Order total", value: money(s.totalCents, s.currencyCode || d.currencyCode) });
  blocks.push({ kind: "facts", rows: facts });

  if (s.lineItems.length) {
    const currency = s.currencyCode || d.currencyCode;
    const shown = s.lineItems.slice(0, MAX_LINE_ITEMS);
    blocks.push({
      kind: "table",
      columns: [
        { title: "Item", width: 0.46 },
        { title: "SKU", width: 0.18 },
        { title: "Qty", width: 0.08, align: "right" },
        { title: "Unit price", width: 0.14, align: "right" },
        { title: "Line total", width: 0.14, align: "right" },
      ],
      rows: shown.map((li) => [
        text(`${li.title}${li.variantTitle ? ` (${li.variantTitle})` : ""}${li.isGiftCard ? " [gift card]" : ""}`),
        text(li.sku ?? ""),
        String(li.quantity),
        money(li.unitPriceCents, currency),
        money(li.unitPriceCents * li.quantity, currency),
      ]),
    });
    if (s.lineItems.length > shown.length) {
      blocks.push({ kind: "paragraph", text: `${s.lineItems.length - shown.length} more line items are on the order in Shopify.` });
    }
    blocks.push({
      kind: "paragraph",
      text: "Line totals are before discounts, shipping and tax. The order total is the amount charged.",
    });
  }

  const billing = addressLines(s.billingAddress);
  const shipping = addressLines(s.shippingAddress);
  if (billing || shipping) {
    blocks.push({ kind: "subheading", text: "Addresses" });
    const rows: Array<{ label: string; value: string }> = [];
    if (billing) rows.push({ label: "Billing address", value: text(billing) });
    if (shipping) rows.push({ label: "Shipping address", value: text(shipping) });
    blocks.push({ kind: "facts", rows });
    if (needsShipping(s) && sameAddress(s.shippingAddress, s.billingAddress)) {
      blocks.push({ kind: "paragraph", text: "The shipping address is the same as the billing address." });
    }
  }
  return { id: "receipt", title: "Order receipt", blocks };
}

function gatewayName(gateway: string): string {
  return gateway === "shopify_payments" ? "Shopify Payments" : words(gateway);
}

function paymentSection(s: OrderSnapshot, accountOpenedShownElsewhere: boolean): PacketSection | null {
  const p = s.payment;
  const facts: Array<{ label: string; value: string }> = [];
  if (p.cardBrand || p.last4) {
    facts.push({ label: "Card", value: text(`${p.cardBrand ?? "Card"}${p.last4 ? ` ending ${p.last4}` : ""}`) });
  }
  if (has(p.gateway)) facts.push({ label: "Processed by", value: gatewayName(p.gateway.trim()) });
  const avs = avsText(p.avsResultCode);
  if (avs) facts.push({ label: "Address check (AVS)", value: avs });
  const cvv = cvvText(p.cvvResultCode);
  if (cvv) facts.push({ label: "Security code (CVV)", value: cvv });
  if (has(p.browserIp)) facts.push({ label: "Purchase IP address", value: text(p.browserIp) });
  if (s.customer?.createdAt && !accountOpenedShownElsewhere) {
    const created = formatDate(s.customer.createdAt);
    if (created !== "unknown date") facts.push({ label: "Customer account opened", value: created });
  }
  const blocks: PacketBlock[] = [];
  if (facts.length) blocks.push({ kind: "facts", rows: facts });
  const journey = journeySentence(s);
  if (journey) blocks.push({ kind: "paragraph", text: journey });
  if (!blocks.length) return null;
  return { id: "payment", title: "Payment verification", blocks };
}

function deliverySection(s: OrderSnapshot): PacketSection | null {
  const active = s.fulfillments.filter((f) => f.status !== "CANCELLED");
  if (!active.length) return null;
  const blocks: PacketBlock[] = [];
  if (!needsShipping(s) && s.lineItems.length) {
    const done = active.find((f) => f.status === "SUCCESS");
    if (done?.createdAt) {
      const giftCard = s.lineItems.some((li) => li.isGiftCard) ? " (gift card issued)" : "";
      blocks.push({
        kind: "paragraph",
        text: `Nothing on the order required shipping. It was fulfilled digitally on ${formatDate(done.createdAt)}${giftCard}.`,
      });
    }
  }
  const shown = active.slice(0, MAX_SHIPMENTS);
  shown.forEach((f, i) => {
    if (!needsShipping(s) && !f.trackingNumber && !f.events?.length) return;
    if (shown.length > 1) blocks.push({ kind: "subheading", text: `Shipment ${i + 1} of ${active.length}` });
    const facts: Array<{ label: string; value: string }> = [];
    if (has(f.trackingCompany)) facts.push({ label: "Carrier", value: text(f.trackingCompany) });
    if (has(f.trackingNumber)) facts.push({ label: "Tracking number", value: text(f.trackingNumber) });
    const url = safeHttpUrl(f.trackingUrl);
    if (url) facts.push({ label: "Tracking link", value: text(url, 400) });
    facts.push({ label: "Fulfilled", value: formatDate(f.createdAt) });
    if (f.inTransitAt) facts.push({ label: "In transit", value: formatDate(f.inTransitAt) });
    if (isDelivered(f)) {
      const at = deliveredAtOf(f);
      const place = deliveredScan(f)?.location?.trim();
      facts.push({
        label: "Delivered",
        value: `${at ? formatDateTime(at) : "Yes (no date from the carrier)"}${place ? `, ${text(place)}` : ""}`,
      });
    } else {
      if (has(f.displayStatus)) facts.push({ label: "Carrier status", value: words(f.displayStatus) });
      if (f.estimatedDeliveryAt) facts.push({ label: "Estimated delivery", value: formatDate(f.estimatedDeliveryAt) });
    }
    blocks.push({ kind: "facts", rows: facts });
    const events = f.events ?? [];
    if (events.length) {
      const list = events.slice(-MAX_EVENTS);
      blocks.push({
        kind: "table",
        columns: [
          { title: "Date (UTC)", width: 0.27 },
          { title: "Carrier scan", width: 0.2 },
          { title: "Location", width: 0.23 },
          { title: "Detail", width: 0.3 },
        ],
        rows: list.map((e) => [formatDateTime(e.happenedAt), eventStatus(e), text(e.location ?? ""), text(e.message ?? "")]),
      });
      if (events.length > list.length) {
        blocks.push({ kind: "paragraph", text: `Showing the latest ${list.length} of ${events.length} carrier scans.` });
      }
    }
  });
  if (needsShipping(s)) {
    const where = addressLines(s.shippingAddress);
    if (where) blocks.push({ kind: "paragraph", text: `Shipping address on the order: ${text(where)}.` });
  }
  if (!blocks.length) return null;
  return { id: "delivery", title: "Fulfillment and delivery", blocks };
}

function historySection(s: OrderSnapshot, d: RemoteDispute): PacketSection | null {
  const facts: Array<{ label: string; value: string }> = [];
  const h = s.customerHistory;
  if (h) {
    // Same rule as the letter: when an earlier order was disputed too, say
    // nothing about history rather than a half-truth.
    if (h.priorDisputed > 0 || h.priorGoodOrders < 1) return null;
    facts.push({ label: "Earlier orders", value: String(h.priorOrders) });
    facts.push({ label: "Paid, fulfilled, never disputed", value: String(h.priorGoodOrders) });
    if (h.firstOrderAt) facts.push({ label: "First order", value: formatDate(h.firstOrderAt) });
  } else {
    const c = s.customer;
    if (!c || c.ordersCount < 2) return null;
    facts.push({ label: "Orders on the account", value: `${c.ordersCount} (${c.ordersCount - 1} besides this one)` });
    facts.push({ label: "Total spent", value: money(c.totalSpentCents, s.currencyCode || d.currencyCode) });
  }
  if (s.customer?.createdAt && formatDate(s.customer.createdAt) !== "unknown date") {
    facts.push({ label: "Account opened", value: formatDate(s.customer.createdAt) });
  }
  const blocks: PacketBlock[] = [{ kind: "facts", rows: facts }];
  if (h && h.sampled > 0 && h.priorOrders >= h.sampled) {
    blocks.push({ kind: "paragraph", text: `Counted from the customer's latest ${h.sampled} orders.` });
  }
  return { id: "history", title: "Customer history", blocks };
}

function refundsSection(s: OrderSnapshot, d: RemoteDispute): PacketSection | null {
  const blocks: PacketBlock[] = [];
  const currency = s.currencyCode || d.currencyCode;
  if (s.refunds.length) {
    const shown = s.refunds.slice(0, MAX_REFUNDS);
    blocks.push({
      kind: "table",
      columns: [
        { title: "Refund date", width: 0.5 },
        { title: "Amount", width: 0.5, align: "right" },
      ],
      rows: shown.map((r) => [formatDate(r.createdAt), money(r.amountCents, currency)]),
    });
    blocks.push({
      kind: "facts",
      rows: [
        { label: "Total refunded", value: money(refundedCents(s), currency) },
        { label: "Disputed amount", value: money(d.amountCents, d.currencyCode || currency) },
      ],
    });
  }
  const returns = s.returns ?? [];
  if (returns.length) {
    blocks.push({ kind: "subheading", text: "Returns" });
    blocks.push({
      kind: "table",
      columns: [
        { title: "Return", width: 0.22 },
        { title: "Status", width: 0.22 },
        { title: "Requested", width: 0.2 },
        { title: "Closed", width: 0.2 },
        { title: "Items", width: 0.16, align: "right" },
      ],
      rows: returns.slice(0, MAX_RETURNS).map((r) => [
        text(r.name ?? "Return"),
        words(r.status),
        r.createdAt ? formatDate(r.createdAt) : "",
        r.closedAt ? formatDate(r.closedAt) : "",
        r.totalQuantity === null ? "" : String(r.totalQuantity),
      ]),
    });
  }
  // "No refund, no return" is itself the evidence for these reasons, but only
  // when the pack actually read the returns (undefined means not read).
  const refundReason = d.reason === "CREDIT_NOT_PROCESSED" || d.reason === "PRODUCT_UNACCEPTABLE";
  if (!s.refunds.length && refundReason) {
    if (s.returns && s.returns.length === 0) {
      blocks.push({ kind: "paragraph", text: `Shopify shows no refund issued on order ${text(s.orderName)}, and no return requested.` });
    } else if (!blocks.length) {
      blocks.push({ kind: "paragraph", text: `Shopify shows no refund issued on order ${text(s.orderName)}.` });
    }
  }
  if (!blocks.length) return null;
  return { id: "refunds", title: "Refunds and returns", blocks };
}

type PolicyKey = "refund" | "shipping" | "terms";
const POLICY_TITLES: Record<PolicyKey, string> = {
  refund: "Refund policy",
  shipping: "Shipping policy",
  terms: "Terms of service",
};

function policiesFor(reason: DisputeReason): PolicyKey[] {
  if (FRAUD_REASONS.includes(reason)) return [];
  switch (reason) {
    case "PRODUCT_NOT_RECEIVED":
      return ["shipping", "refund"];
    case "PRODUCT_UNACCEPTABLE":
    case "CREDIT_NOT_PROCESSED":
      return ["refund", "shipping"];
    case "SUBSCRIPTION_CANCELLED":
      return ["terms", "refund"];
    case "DUPLICATE":
      return ["refund"];
    default:
      return ["refund", "shipping", "terms"];
  }
}

function policiesSection(s: OrderSnapshot, d: RemoteDispute, readAt: string | null): PacketSection | null {
  const blocks: PacketBlock[] = [];
  for (const key of policiesFor(d.reason)) {
    const body = plainText(s.policies[key]);
    if (!body) continue;
    blocks.push({ kind: "subheading", text: POLICY_TITLES[key] });
    const clipped = clip(body, POLICY_LIMIT);
    for (const para of clipped.split(/\n\s*\n/)) {
      if (para.trim()) blocks.push({ kind: "paragraph", text: para.trim() });
    }
    if (clipped.length < body.length) {
      blocks.push({ kind: "paragraph", text: "(Excerpt. The full policy is published on the store.)" });
    }
  }
  if (!blocks.length) return null;
  const when = readAt ? ` on ${formatDate(readAt)}` : "";
  blocks.unshift({
    kind: "paragraph",
    text: `As published in the store's Shopify policy settings when this evidence was collected${when}.`,
  });
  return { id: "policies", title: "Store policies", blocks };
}

function communicationSection(notes: string | null): PacketSection | null {
  const t = notes?.replace(/\r\n/g, "\n").trim();
  if (!t) return null;
  const clipped = clip(t, NOTES_LIMIT);
  return {
    id: "communication",
    title: "Customer communication",
    blocks: [
      { kind: "paragraph", text: "The merchant's record of contact with the customer:" },
      ...clipped.split(/\n\s*\n/).filter((p) => p.trim()).map((p) => ({ kind: "paragraph" as const, text: p.trim() })),
    ],
  };
}

function letterSection(draft: EvidenceFields | null): PacketSection | null {
  if (!draft) return null;
  const blocks: PacketBlock[] = [];
  const add = (heading: string | null, body: string | undefined) => {
    const t = body?.replace(/\r\n/g, "\n").trim();
    if (!t) return;
    if (heading) blocks.push({ kind: "subheading", text: heading });
    for (const para of clip(t, LETTER_FIELD_LIMIT).split(/\n\s*\n/)) {
      if (para.trim()) blocks.push({ kind: "paragraph", text: para.trim() });
    }
  };
  add(null, draft.uncategorizedText);
  add("Why the refund was not issued", draft.refundRefusalExplanation);
  add("Cancellation", draft.cancellationRebuttal);
  if (!blocks.length) return null;
  return { id: "letter", title: "Response letter", blocks };
}

// --- ordering ----------------------------------------------------------------

const EXHIBIT_ORDER: Partial<Record<DisputeReason, PacketSectionId[]>> & { default: PacketSectionId[] } = {
  PRODUCT_NOT_RECEIVED: ["receipt", "delivery", "history", "communication", "policies", "payment", "refunds"],
  FRAUDULENT: ["receipt", "payment", "history", "delivery", "communication", "refunds"],
  UNRECOGNIZED: ["receipt", "payment", "history", "delivery", "communication", "refunds"],
  DEBIT_NOT_AUTHORIZED: ["receipt", "payment", "history", "delivery", "communication", "refunds"],
  PRODUCT_UNACCEPTABLE: ["receipt", "delivery", "refunds", "policies", "communication", "history", "payment"],
  CREDIT_NOT_PROCESSED: ["receipt", "refunds", "policies", "communication", "delivery", "history", "payment"],
  SUBSCRIPTION_CANCELLED: ["receipt", "policies", "communication", "history", "delivery", "refunds", "payment"],
  DUPLICATE: ["receipt", "payment", "refunds", "delivery", "history", "communication", "policies"],
  default: ["receipt", "delivery", "payment", "history", "refunds", "policies", "communication"],
};

/** Order of the exhibits for this reason; the letter always comes last. */
export function sectionOrder(reason: DisputeReason): PacketSectionId[] {
  return [...(EXHIBIT_ORDER[reason] ?? EXHIBIT_ORDER.default), "letter"];
}

/** Checklist items (evidence.ts keys) that name evidence shown in a section. */
const HIGHLIGHT_SECTION: Record<string, PacketSectionId> = {
  delivery: "delivery",
  digital_delivery: "delivery",
  tracking: "delivery",
  address_match: "receipt",
  avs: "payment",
  cvv: "payment",
  ip: "payment",
  history: "history",
  refund: "refunds",
  returns: "refunds",
  refund_policy: "policies",
  shipping_policy: "policies",
  terms: "policies",
  product: "receipt",
  communication: "communication",
  // "risk" (Shopify's fraud analysis) is internal and never listed.
};

// --- build -------------------------------------------------------------------

export function buildPacket(input: PacketInput): PacketModel {
  if (input.redactedAt) {
    throw new PacketUnavailableError("The customer's data on this dispute was erased at their request.", "redacted");
  }
  const s = input.snapshot;
  if (!s) throw new PacketUnavailableError("Build the evidence pack first.", "no_pack");
  const d = input.dispute;
  const now = input.now ?? new Date();
  const readAt = isoOf(input.snapshotAt);
  const orderName = s.orderName || d.order?.name || "";
  const isInquiry = d.type === "INQUIRY";

  const history = historySection(s, d);
  const built: Record<PacketSectionId, PacketSection | null> = {
    receipt: receiptSection(s, d),
    // The history section already shows when the account was opened.
    payment: paymentSection(s, history !== null),
    delivery: deliverySection(s),
    history,
    refunds: refundsSection(s, d),
    policies: policiesSection(s, d, readAt),
    communication: communicationSection(input.merchantNotes),
    letter: letterSection(input.draft),
  };
  const sections = sectionOrder(d.reason)
    .map((id) => built[id])
    .filter((x): x is PacketSection => x !== null && x.blocks.length > 0);

  const present = new Set(sections.map((x) => x.id));
  const titleOf = (id: PacketSectionId) => sections.find((x) => x.id === id)?.title ?? "";
  const highlights = (input.assessment?.checklist ?? [])
    .filter((item) => item.status === "strong" && HIGHLIGHT_SECTION[item.key] && present.has(HIGHLIGHT_SECTION[item.key]))
    .map((item) => {
      const where = titleOf(HIGHLIGHT_SECTION[item.key]);
      return where === item.label ? item.label : `${item.label} (see ${where})`;
    });

  const reason = reasonLabel(d.reason);
  const coverFacts: Array<{ label: string; value: string }> = [
    { label: "Store", value: text(input.storeName) },
    { label: "Order", value: `${text(orderName)}, placed ${formatDate(s.createdAt)}` },
    { label: "Disputed amount", value: money(d.amountCents, d.currencyCode || s.currencyCode) },
    {
      label: "Reason",
      value: `${reason[0].toUpperCase()}${reason.slice(1)}${d.networkReasonCode ? ` (network code ${text(d.networkReasonCode, 40)})` : ""}`,
    },
    { label: "Type", value: isInquiry ? "Inquiry" : "Chargeback" },
    { label: "Opened", value: formatDate(d.initiatedAt) },
  ];
  const disputeNumber = d.id.split("/").pop();
  if (disputeNumber) coverFacts.push({ label: "Shopify dispute ID", value: text(disputeNumber, 40) });
  if (has(input.supportEmail)) coverFacts.push({ label: "Merchant contact", value: text(input.supportEmail) });

  const storeName = text(input.storeName, 120) || "Merchant";
  return {
    title: `Evidence for order ${orderName}`.trim(),
    filename: packetFilename(orderName, disputeNumber || "dispute"),
    storeName,
    orderName,
    pageSize: ["USD", "CAD", "MXN"].includes((d.currencyCode || s.currencyCode || "").toUpperCase()) ? "LETTER" : "A4",
    cover: {
      heading: isInquiry ? "Response to a payment inquiry" : "Response to a chargeback",
      facts: coverFacts,
      summary: firstParagraph(input.draft?.uncategorizedText),
      highlights,
      contents: sections.map((x) => x.title),
    },
    sections,
    footer: `${storeName} · ${orderName ? `Order ${orderName} · ` : ""}Prepared ${formatDate(now.toISOString())} from Shopify order records`,
    generatedAt: now.toISOString(),
  };
}

/** Only http(s) links; anything else (javascript:, data:) is dropped. */
function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}
