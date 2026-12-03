// The free public response-letter tool (/tools/response-letter). A merchant
// picks the dispute reason, types a few order details, and gets a plain-text
// rebuttal letter plus a checklist of evidence to attach. Pure and client-safe:
// the page recomputes as the visitor types, and nothing leaves the browser.
//
// The wording here is its own on purpose. It doesn't share code with the
// in-app drafter (app/lib/disputes/draft), which works from Shopify data
// rather than a form.
//
// Output is plain text only. Whatever the visitor types (including things that
// look like HTML) comes back as the same characters, and the page renders it
// as text, never as markup.

import { DISPUTE_REASONS, type DisputeReason } from "./disputes/types";

export type LetterKind =
  | "not_received"
  | "fraudulent"
  | "unrecognized"
  | "not_as_described"
  | "credit_not_processed"
  | "subscription_cancelled"
  | "duplicate"
  | "general";

export interface ReasonOption {
  reason: DisputeReason;
  label: string; // as Shopify shows it in the dispute
  kind: LetterKind;
  common: boolean; // listed first; the rest are rare bank-side reasons
}

export const LETTER_REASONS: ReasonOption[] = [
  { reason: "PRODUCT_NOT_RECEIVED", label: "Product not received", kind: "not_received", common: true },
  { reason: "FRAUDULENT", label: "Fraudulent", kind: "fraudulent", common: true },
  { reason: "UNRECOGNIZED", label: "Unrecognized", kind: "unrecognized", common: true },
  { reason: "PRODUCT_UNACCEPTABLE", label: "Product unacceptable", kind: "not_as_described", common: true },
  { reason: "CREDIT_NOT_PROCESSED", label: "Credit not processed", kind: "credit_not_processed", common: true },
  { reason: "SUBSCRIPTION_CANCELLED", label: "Subscription cancelled", kind: "subscription_cancelled", common: true },
  { reason: "DUPLICATE", label: "Duplicate", kind: "duplicate", common: true },
  { reason: "GENERAL", label: "General", kind: "general", common: true },
  { reason: "CUSTOMER_INITIATED", label: "Customer initiated", kind: "general", common: true },
  { reason: "DEBIT_NOT_AUTHORIZED", label: "Debit not authorized", kind: "fraudulent", common: false },
  { reason: "BANK_CANNOT_PROCESS", label: "Bank cannot process", kind: "general", common: false },
  { reason: "INCORRECT_ACCOUNT_DETAILS", label: "Incorrect account details", kind: "general", common: false },
  { reason: "INSUFFICIENT_FUNDS", label: "Insufficient funds", kind: "general", common: false },
];

export function reasonOption(reason: string | null | undefined): ReasonOption | undefined {
  return LETTER_REASONS.find((r) => r.reason === reason);
}

/** Accepts a DisputeReason or a guide-style slug ("product-not-received"), case-insensitively. */
export function parseReason(raw: string | null | undefined): DisputeReason | undefined {
  if (!raw) return undefined;
  const key = raw.trim().toUpperCase().replace(/-/g, "_");
  return (DISPUTE_REASONS as readonly string[]).includes(key) ? (key as DisputeReason) : undefined;
}

export const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "AUD", "NZD"] as const;

export type YesNo = "" | "yes" | "no";
export type CheckResult = "" | "match" | "partial" | "no_match";
export type ReturnStatus =
  | ""
  | "no_contact" // the customer never asked for a return or refund
  | "offered" // we offered a return or refund; the item wasn't sent back
  | "outside_window" // asked after the return window closed
  | "returned_refunded"
  | "refunded_no_return";
export type CancelStatus = "" | "none_before" | "after_charge";

export interface LetterInput {
  reason: DisputeReason;
  inquiry: boolean; // an inquiry (no money moved yet) rather than a chargeback
  storeName: string;
  supportEmail: string;
  orderNumber: string;
  orderDate: string; // YYYY-MM-DD from a date input, or free text
  amount: string;
  currency: string;
  customerName: string;
  items: string;
  shippedDate: string;
  carrier: string;
  trackingNumber: string;
  deliveryDate: string;
  deliveredTo: string;
  addressMatch: YesNo;
  avs: CheckResult;
  cvv: CheckResult;
  ipLocation: string;
  priorOrders: string;
  statementName: string;
  productDescription: string;
  refundPolicy: string;
  returnStatus: ReturnStatus;
  refundAmount: string;
  refundDate: string;
  subscriptionTerms: string;
  renewalDate: string;
  cancelStatus: CancelStatus;
  cancelDate: string;
  otherOrderNumber: string;
  otherOrderDate: string;
  orderDifferences: string;
  contactNotes: string;
}

export const LETTER_DEFAULTS: LetterInput = {
  reason: "PRODUCT_NOT_RECEIVED",
  inquiry: false,
  storeName: "",
  supportEmail: "",
  orderNumber: "",
  orderDate: "",
  amount: "",
  currency: "USD",
  customerName: "",
  items: "",
  shippedDate: "",
  carrier: "",
  trackingNumber: "",
  deliveryDate: "",
  deliveredTo: "",
  addressMatch: "",
  avs: "",
  cvv: "",
  ipLocation: "",
  priorOrders: "",
  statementName: "",
  productDescription: "",
  refundPolicy: "",
  returnStatus: "",
  refundAmount: "",
  refundDate: "",
  subscriptionTerms: "",
  renewalDate: "",
  cancelStatus: "",
  cancelDate: "",
  otherOrderNumber: "",
  otherOrderDate: "",
  orderDifferences: "",
  contactNotes: "",
};

// ---------------------------------------------------------------------------
// Form description. The page renders fields from this, so which questions are
// asked for which reason lives next to the letter text that uses them.

type TextKey = {
  [K in keyof LetterInput]: LetterInput[K] extends string ? K : never;
}[keyof LetterInput];

export interface FieldSpec {
  key: Exclude<TextKey, "reason">;
  label: string;
  type: "text" | "email" | "date" | "number" | "textarea" | "select";
  hint?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  kinds: LetterKind[] | "all";
  section: "order" | "shipping" | "payment" | "details";
}

const ALL_SHIPPED: LetterKind[] = [
  "not_received",
  "fraudulent",
  "unrecognized",
  "not_as_described",
  "subscription_cancelled",
  "duplicate",
  "general",
];
const PAYMENT_CHECKS: LetterKind[] = ["fraudulent", "unrecognized", "general"];
const REFUNDS: LetterKind[] = ["not_as_described", "credit_not_processed", "duplicate", "general"];

export const LETTER_FIELDS: FieldSpec[] = [
  { key: "storeName", label: "Store name", type: "text", placeholder: "Acme Outfitters", kinds: "all", section: "order" },
  { key: "supportEmail", label: "Support email", type: "email", placeholder: "help@acme.com", hint: "Optional. Goes in the sign-off.", kinds: "all", section: "order" },
  { key: "orderNumber", label: "Order number", type: "text", placeholder: "#1042", kinds: "all", section: "order" },
  { key: "orderDate", label: "Order date", type: "date", kinds: "all", section: "order" },
  { key: "amount", label: "Disputed amount", type: "number", placeholder: "120.00", kinds: "all", section: "order" },
  { key: "currency", label: "Currency", type: "select", options: CURRENCIES.map((c) => ({ value: c, label: c })), kinds: "all", section: "order" },
  { key: "customerName", label: "Customer name", type: "text", hint: "Optional. As it appears on the order.", kinds: "all", section: "order" },
  { key: "items", label: "What they bought", type: "text", placeholder: "1 x Waxed canvas jacket (M, olive)", kinds: "all", section: "order" },

  { key: "shippedDate", label: "Ship date", type: "date", kinds: ALL_SHIPPED, section: "shipping" },
  { key: "carrier", label: "Carrier", type: "text", placeholder: "UPS", kinds: ALL_SHIPPED, section: "shipping" },
  { key: "trackingNumber", label: "Tracking number", type: "text", kinds: ALL_SHIPPED, section: "shipping" },
  { key: "deliveryDate", label: "Delivery date", type: "date", hint: "The date the carrier marked it delivered.", kinds: ALL_SHIPPED, section: "shipping" },
  { key: "deliveredTo", label: "Delivered to", type: "text", placeholder: "Street, city, postal code", hint: "Optional. The delivery address.", kinds: ["not_received", "fraudulent", "unrecognized", "general"], section: "shipping" },
  {
    key: "addressMatch",
    label: "Shipping address matches billing?",
    type: "select",
    options: [
      { value: "", label: "Not sure" },
      { value: "yes", label: "Yes, same address" },
      { value: "no", label: "No, different address" },
    ],
    kinds: ["not_received", "fraudulent", "unrecognized", "general"],
    section: "shipping",
  },

  {
    key: "avs",
    label: "Address check (AVS)",
    type: "select",
    hint: "In the order's payment details in Shopify.",
    options: [
      { value: "", label: "Not sure" },
      { value: "match", label: "Full match" },
      { value: "partial", label: "Partial match" },
      { value: "no_match", label: "No match" },
    ],
    kinds: PAYMENT_CHECKS,
    section: "payment",
  },
  {
    key: "cvv",
    label: "Security code check (CVV)",
    type: "select",
    options: [
      { value: "", label: "Not sure" },
      { value: "match", label: "Matched" },
      { value: "no_match", label: "Didn't match" },
    ],
    kinds: PAYMENT_CHECKS,
    section: "payment",
  },
  { key: "ipLocation", label: "Where the order was placed from", type: "text", placeholder: "Portland, Oregon, US", hint: "Optional. The IP location in the order's fraud analysis.", kinds: ["fraudulent", "unrecognized"], section: "payment" },
  { key: "statementName", label: "Name on the card statement", type: "text", placeholder: "ACME OUTFITTERS", hint: "What the customer sees on their statement. Check Shopify Payments settings.", kinds: ["unrecognized", "fraudulent"], section: "payment" },
  { key: "priorOrders", label: "Earlier orders from this customer", type: "number", hint: "Ones they didn't dispute. Leave empty if none.", kinds: ["not_received", "fraudulent", "unrecognized", "subscription_cancelled", "duplicate", "general"], section: "payment" },

  { key: "productDescription", label: "How the product was described", type: "textarea", hint: "Key points from the product page: material, size, condition.", kinds: ["not_as_described", "general"], section: "details" },
  { key: "refundPolicy", label: "Refund and return policy", type: "textarea", placeholder: "Returns accepted within 30 days of delivery, unused and in original packaging.", hint: "The relevant part, in a sentence or two.", kinds: ["not_as_described", "credit_not_processed", "subscription_cancelled", "general"], section: "details" },
  {
    key: "returnStatus",
    label: "What happened with a return or refund?",
    type: "select",
    options: [
      { value: "", label: "Not sure / not relevant" },
      { value: "no_contact", label: "Customer never asked us for a return or refund" },
      { value: "offered", label: "We offered a return or refund; nothing came back" },
      { value: "outside_window", label: "They asked after the return window closed" },
      { value: "returned_refunded", label: "Item came back and we refunded" },
      { value: "refunded_no_return", label: "We refunded without a return" },
    ],
    kinds: REFUNDS,
    section: "details",
  },
  { key: "refundAmount", label: "Refund amount", type: "number", hint: "Only if you already refunded.", kinds: REFUNDS, section: "details" },
  { key: "refundDate", label: "Refund date", type: "date", kinds: REFUNDS, section: "details" },
  { key: "subscriptionTerms", label: "Subscription and cancellation terms", type: "textarea", placeholder: "Cancel any time before the renewal date from your account page.", kinds: ["subscription_cancelled"], section: "details" },
  { key: "renewalDate", label: "Date of the disputed renewal charge", type: "date", kinds: ["subscription_cancelled"], section: "details" },
  {
    key: "cancelStatus",
    label: "Cancellation request",
    type: "select",
    options: [
      { value: "", label: "Not sure" },
      { value: "none_before", label: "None on record before this charge" },
      { value: "after_charge", label: "They cancelled after this charge" },
    ],
    kinds: ["subscription_cancelled"],
    section: "details",
  },
  { key: "cancelDate", label: "Date they cancelled", type: "date", hint: "Only if they did.", kinds: ["subscription_cancelled"], section: "details" },
  { key: "otherOrderNumber", label: "The other order number", type: "text", placeholder: "#1043", hint: "The charge the customer thinks is a duplicate.", kinds: ["duplicate"], section: "details" },
  { key: "otherOrderDate", label: "The other order's date", type: "date", kinds: ["duplicate"], section: "details" },
  { key: "orderDifferences", label: "How the two orders differ", type: "textarea", placeholder: "Different items, sizes, or shipping addresses.", kinds: ["duplicate"], section: "details" },
  { key: "contactNotes", label: "Your contact with the customer", type: "textarea", hint: "Optional. What they told you and what you offered, with dates.", kinds: "all", section: "details" },
];

export function fieldsFor(kind: LetterKind): FieldSpec[] {
  return LETTER_FIELDS.filter((f) => f.kinds === "all" || f.kinds.includes(kind));
}

// ---------------------------------------------------------------------------
// Cleaning. Everything is treated as untrusted text: control characters go,
// whitespace collapses, length is capped. Nothing is HTML-escaped here because
// the output is plain text; the page renders it as text.

const SHORT = 200;
const LONG = 1500;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

function clip(t: string, max: number): string {
  if (t.length <= max) return t;
  return t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
}

/** One line of untrusted text: no control characters, single spaces, capped. */
export function cleanLine(v: unknown, max = SHORT): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return clip(String(v).replace(CONTROL, "").replace(/\s+/g, " ").trim(), max);
}

/** Free text from a textarea, folded into one line so it sits inside a paragraph. */
export function cleanNote(v: unknown, max = LONG): string {
  return cleanLine(v, max);
}

/** "Text." — adds a full stop unless the text already ends with punctuation. */
function stop(t: string): string {
  return /[.!?…)"”']$/.test(t) ? t : `${t}.`;
}

/** Formats YYYY-MM-DD as "November 2, 2026". Anything else is kept as typed. */
export function formatDay(raw: unknown): string {
  const t = cleanLine(raw, 60);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return t;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) return t;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(d);
}

function dayValue(raw: unknown): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanLine(raw, 60));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** "$120.00" for numbers; free text is kept as typed; empty or zero is "". */
export function formatAmount(raw: unknown, currency: unknown): string {
  const t = cleanLine(raw, 40);
  if (!t) return "";
  const code = (CURRENCIES as readonly string[]).includes(String(currency)) ? String(currency) : "USD";
  const n = Number(t.replace(/[,\s$€£]/g, ""));
  if (!Number.isFinite(n)) return t;
  if (n <= 0) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(n);
}

/** "#1042" for bare numbers, otherwise as typed. */
export function formatOrder(raw: unknown): string {
  const t = cleanLine(raw, 60);
  return /^\d+$/.test(t) ? `#${t}` : t;
}

function count(raw: unknown): number {
  const n = Number.parseInt(cleanLine(raw, 12), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0;
}

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `${n} ${one}` : `${n} ${many}`);

// ---------------------------------------------------------------------------
// Evidence checklist. `have` is true when the form shows the merchant has it,
// false when the form shows they don't (or left it empty), and null when the
// form can't tell (policies, receipts: every store has these).

export interface ChecklistItem {
  id: string;
  item: string;
  why: string;
  have: boolean | null;
  /** How the letter's attachment list names it, when different from `item`. */
  attachAs?: string;
}

type Facts = ReturnType<typeof readFacts>;

function readFacts(input: Partial<LetterInput>) {
  const i = { ...LETTER_DEFAULTS, ...input };
  return {
    storeName: cleanLine(i.storeName, 120),
    supportEmail: cleanLine(i.supportEmail, 120),
    orderNumber: formatOrder(i.orderNumber),
    orderDate: formatDay(i.orderDate),
    amount: formatAmount(i.amount, i.currency),
    customerName: cleanLine(i.customerName, 120),
    items: cleanLine(i.items, 400),
    shippedDate: formatDay(i.shippedDate),
    carrier: cleanLine(i.carrier, 80),
    trackingNumber: cleanLine(i.trackingNumber, 80),
    deliveryDate: formatDay(i.deliveryDate),
    deliveredTo: cleanLine(i.deliveredTo),
    addressMatch: i.addressMatch === "yes" || i.addressMatch === "no" ? i.addressMatch : "",
    avs: (["match", "partial", "no_match"] as const).find((v) => v === i.avs) ?? "",
    cvv: (["match", "no_match"] as const).find((v) => v === i.cvv) ?? "",
    ipLocation: cleanLine(i.ipLocation, 120),
    priorOrders: count(i.priorOrders),
    statementName: cleanLine(i.statementName, 60),
    productDescription: cleanNote(i.productDescription),
    refundPolicy: cleanNote(i.refundPolicy),
    returnStatus: (
      ["no_contact", "offered", "outside_window", "returned_refunded", "refunded_no_return"] as const
    ).find((v) => v === i.returnStatus) ?? "",
    refundAmount: formatAmount(i.refundAmount, i.currency),
    refundDate: formatDay(i.refundDate),
    subscriptionTerms: cleanNote(i.subscriptionTerms),
    renewalDate: formatDay(i.renewalDate),
    renewalDay: dayValue(i.renewalDate),
    cancelStatus: (["none_before", "after_charge"] as const).find((v) => v === i.cancelStatus) ?? "",
    cancelDate: formatDay(i.cancelDate),
    cancelDay: dayValue(i.cancelDate),
    otherOrderNumber: formatOrder(i.otherOrderNumber),
    otherOrderDate: formatDay(i.otherOrderDate),
    orderDifferences: cleanNote(i.orderDifferences),
    contactNotes: cleanNote(i.contactNotes),
  };
}

const has = (s: string) => s.length > 0;
const orNull = (s: string): true | null => (has(s) ? true : null);

function checklistFor(kind: LetterKind, f: Facts): ChecklistItem[] {
  const noRefundDue = f.returnStatus === "no_contact" || f.returnStatus === "offered" || f.returnStatus === "outside_window";
  const delivery: ChecklistItem = {
    id: "delivery",
    item: "Carrier proof of delivery",
    why: "A screenshot or PDF of the tracking page showing the delivered scan and date.",
    have: has(f.deliveryDate),
  };
  const tracking: ChecklistItem = {
    id: "tracking",
    item: "Tracking number and carrier",
    why: "So the bank can check the delivery itself. Include the tracking link.",
    have: has(f.trackingNumber),
  };
  const address: ChecklistItem = {
    id: "address",
    item: "Shipping and billing address side by side",
    why: "Shows the parcel went where the cardholder lives.",
    have: f.addressMatch === "yes",
  };
  const history: ChecklistItem = {
    id: "history",
    item: "The customer's earlier orders",
    why: "Undisputed past orders from the same customer make this claim less believable.",
    have: f.priorOrders > 0,
  };
  const receipt: ChecklistItem = {
    id: "receipt",
    item: "Order confirmation or receipt",
    why: "Shows what was bought, when, and for how much.",
    have: null,
  };
  const messages: ChecklistItem = {
    id: "messages",
    item: "Emails or chats with the customer",
    why: "Any message where they confirm receipt, or where you offered a fix, carries a lot of weight.",
    have: has(f.contactNotes),
  };
  const policy: ChecklistItem = {
    id: "policy",
    item: "Your refund and return policy",
    attachAs: "Our refund and return policy",
    why: "A screenshot of the policy as shown on your store, ideally where it appears at checkout.",
    have: orNull(f.refundPolicy),
  };
  const shippingPolicy: ChecklistItem = {
    id: "shipping-policy",
    item: "Your shipping policy",
    attachAs: "Our shipping policy",
    why: "Especially what happens once the carrier marks a parcel delivered.",
    have: null,
  };
  const avs: ChecklistItem = {
    id: "avs",
    item: "Address verification (AVS) result",
    why: "A match means whoever paid knew the cardholder's billing address.",
    have: f.avs === "match" || f.avs === "partial",
  };
  const cvv: ChecklistItem = {
    id: "cvv",
    item: "Security code (CVV) result",
    why: "A match shows the buyer had the card or its full details.",
    have: f.cvv === "match",
  };
  const ip: ChecklistItem = {
    id: "ip",
    item: "IP address and location of the purchase",
    why: "From the order's fraud analysis. A location near the billing address supports a real purchase.",
    have: has(f.ipLocation),
  };
  const refund: ChecklistItem = {
    id: "refund",
    item: "The refund record",
    why: "The refund's date and amount from the order timeline.",
    have: has(f.refundAmount) || has(f.refundDate),
  };
  const product: ChecklistItem = {
    id: "product",
    item: "The product page",
    attachAs: "The product page as the customer saw it",
    why: "A screenshot of the description and photos as the customer saw them.",
    have: orNull(f.productDescription),
  };

  switch (kind) {
    case "not_received":
      return [delivery, tracking, address, history, shippingPolicy, messages];
    case "fraudulent":
      return [avs, cvv, delivery, address, history, ip, messages];
    case "unrecognized":
      return [
        {
          id: "statement",
          item: "The name on the card statement",
          why: "Customers often dispute a charge only because they don't recognize the store name.",
          have: has(f.statementName),
        },
        receipt,
        avs,
        cvv,
        delivery,
        history,
        messages,
      ];
    case "not_as_described":
      return [product, policy, delivery, messages, refund];
    case "credit_not_processed":
      // When no refund was due, the policy is the evidence and a refund record doesn't exist.
      return noRefundDue ? [policy, delivery, messages] : [refund, policy, delivery, messages];
    case "subscription_cancelled":
      return [
        {
          id: "terms",
          item: "Your subscription terms and cancellation policy",
          attachAs: "Our subscription terms and cancellation policy",
          why: "How and when a cancellation takes effect, and where the customer agreed to it.",
          have: orNull(f.subscriptionTerms),
        },
        {
          id: "cancel-record",
          item: "The cancellation record (or proof there was none)",
          attachAs: "The customer's subscription and cancellation record",
          why: "The date the customer cancelled, from your subscription app.",
          have: f.cancelStatus !== "" ? true : null,
        },
        { ...history, item: "Earlier charges the customer didn't dispute" },
        { ...delivery, item: "Proof of delivery for this period" },
        messages,
      ];
    case "duplicate":
      return [
        {
          id: "both-orders",
          item: "Both orders, side by side",
          why: "Different items, dates or amounts show the charges were separate purchases.",
          have: has(f.otherOrderNumber),
        },
        { ...delivery, item: "Proof of delivery for each order" },
        { ...refund, why: "If one charge was already refunded, its date and amount." },
        history,
      ];
    case "general":
      return [delivery, avs, cvv, history, policy, product, messages];
  }
}

// ---------------------------------------------------------------------------
// Letter text.

function shippingSentences(f: Facts): string[] {
  const out: string[] = [];
  const via = has(f.carrier) ? ` with ${f.carrier}` : "";
  const track = has(f.trackingNumber) ? `, tracking number ${f.trackingNumber}` : "";
  if (has(f.shippedDate) || has(via) || has(track)) {
    out.push(`We shipped the order${has(f.shippedDate) ? ` on ${f.shippedDate}` : ""}${via}${track}.`);
  }
  if (has(f.deliveryDate)) {
    const to = has(f.deliveredTo) ? ` to ${f.deliveredTo}` : "";
    out.push(`The carrier marked it delivered${to} on ${f.deliveryDate}.`);
  } else if (has(f.deliveredTo)) {
    out.push(`It was sent to ${f.deliveredTo}.`);
  }
  if (f.addressMatch === "yes") out.push("The delivery address is the same as the cardholder's billing address.");
  return out;
}

function paymentSentence(f: Facts): string | null {
  const checks: string[] = [];
  if (f.avs === "match") checks.push("the address verification (AVS) check matched the billing street and postal code");
  if (f.avs === "partial") checks.push("the address verification (AVS) check returned a partial match");
  if (f.cvv === "match") checks.push("the card security code (CVV) matched");
  if (!checks.length) return null;
  const s = list(checks);
  return `At checkout, ${s}.`;
}

function historySentence(f: Facts, subscription = false): string | null {
  if (!f.priorOrders) return null;
  return subscription
    ? `The customer paid ${plural(f.priorOrders, "earlier charge", "earlier charges")} on this subscription without disputing them.`
    : `The customer has ${plural(f.priorOrders, "earlier order", "earlier orders")} with us that they did not dispute.`;
}

function refundSentences(f: Facts): string[] {
  const out: string[] = [];
  const refunded = has(f.refundAmount) || has(f.refundDate);
  const refundText = `${has(f.refundAmount) ? ` ${f.refundAmount}` : ""}${has(f.refundDate) ? ` on ${f.refundDate}` : ""}`;
  switch (f.returnStatus) {
    case "no_contact":
      out.push("The customer did not contact us about a problem or ask for a return or refund before opening this dispute.");
      break;
    case "offered":
      out.push("We offered the customer a return or refund under our policy. The item has not been sent back to us.");
      break;
    case "outside_window":
      out.push("The customer asked for a return after the return window in our policy had closed.");
      break;
    case "returned_refunded":
      out.push(`The customer returned the item and we refunded${refundText || " them"}.`);
      break;
    case "refunded_no_return":
      out.push(`We refunded the customer${refundText} without asking for the item back.`);
      break;
    default:
      if (refunded) out.push(`We refunded the customer${refundText}.`);
  }
  if (refunded && (f.returnStatus === "returned_refunded" || f.returnStatus === "refunded_no_return" || f.returnStatus === "")) {
    out.push("The refund record is attached. Refunds can take several business days to show on a card statement.");
  }
  return out;
}

/**
 * One-line summary after the opening. Each claim rests on something the
 * merchant entered; with nothing to back a claim, it falls back to a neutral
 * line, because the page promises the letter only states what was filled in.
 */
function summaryFor(kind: LetterKind, f: Facts): string {
  const refunded =
    has(f.refundAmount) || has(f.refundDate) || f.returnStatus === "returned_refunded" || f.returnStatus === "refunded_no_return";
  const neutral = "The details below set out the order and our response.";
  switch (kind) {
    case "not_received":
      if (has(f.deliveryDate)) return "The order was shipped and the carrier confirms it was delivered.";
      return has(f.shippedDate) || has(f.carrier) || has(f.trackingNumber) ? "The order was shipped; the details are below." : neutral;
    case "fraudulent":
    case "unrecognized": {
      const backed = Boolean(paymentSentence(f)) || has(f.ipLocation) || f.addressMatch === "yes" || f.priorOrders > 0;
      if (!backed) return kind === "unrecognized" ? "This is a purchase from our store; the details are below." : neutral;
      return kind === "unrecognized"
        ? "This is a genuine purchase from our store, and the details below indicate the cardholder made it."
        : "The details below indicate the cardholder placed this order.";
    }
    case "not_as_described":
      if (has(f.productDescription) && has(f.refundPolicy)) {
        return "The details below show what the listing described and how the customer could return it under our policy.";
      }
      return neutral;
    case "credit_not_processed":
      if (refunded) return "The customer has already been refunded.";
      return has(f.refundPolicy) ? "Our refund policy, quoted below, sets out when a refund is due." : neutral;
    case "subscription_cancelled":
      if (f.cancelStatus === "none_before" || f.cancelStatus === "after_charge") {
        return "The disputed charge was made under the subscription terms, before any cancellation took effect.";
      }
      return has(f.subscriptionTerms) ? "The disputed charge was made under the subscription terms quoted below." : neutral;
    case "duplicate":
      if (refunded) return "The duplicate charge has already been refunded.";
      return has(f.otherOrderNumber) ? "The charges are for separate orders, not the same purchase twice." : neutral;
    case "general":
      return neutral;
  }
}

function bodyFor(kind: LetterKind, f: Facts): string[] {
  const p: Array<string | null> = [];
  const shipping = shippingSentences(f).join(" ");
  const notes = has(f.contactNotes) ? `Our contact with the customer: ${stop(f.contactNotes)}` : null;
  const policy = has(f.refundPolicy) ? `Our refund and return policy says: "${stop(f.refundPolicy)}"` : null;

  switch (kind) {
    case "not_received": {
      p.push(shipping || null);
      p.push(has(f.trackingNumber) ? "The full tracking history is attached and can be checked on the carrier's website." : null);
      p.push(historySentence(f));
      p.push(notes);
      if (has(f.deliveryDate)) {
        p.push("Because the carrier confirms delivery, we believe the cardholder received the order.");
      }
      break;
    }
    case "fraudulent":
    case "unrecognized": {
      if (kind === "unrecognized" && has(f.statementName)) {
        p.push(
          `The charge appears on the cardholder's statement as "${f.statementName}". The cardholder may not have recognized our store under that name.`,
        );
      }
      const pay = [paymentSentence(f), has(f.ipLocation) ? `The order was placed from an IP address in ${stop(f.ipLocation)}` : null]
        .filter(Boolean)
        .join(" ");
      p.push(pay || null);
      p.push(shipping || null);
      p.push(historySentence(f));
      p.push(notes);
      if (pay || f.addressMatch === "yes" || f.priorOrders) {
        p.push("Taken together, these details indicate the cardholder authorized this purchase.");
      }
      break;
    }
    case "not_as_described": {
      p.push(has(f.productDescription) ? `The product page described the item as: "${stop(f.productDescription)}"` : null);
      p.push(shipping || null);
      p.push(policy);
      p.push(refundSentences(f).join(" ") || null);
      p.push(notes);
      if (f.returnStatus === "no_contact" || f.returnStatus === "offered" || f.returnStatus === "outside_window") {
        p.push("The customer could have returned the item under our policy instead of disputing the charge.");
      }
      break;
    }
    case "credit_not_processed": {
      p.push(refundSentences(f).join(" ") || null);
      p.push(policy);
      p.push(notes);
      break;
    }
    case "subscription_cancelled": {
      p.push(has(f.subscriptionTerms) ? `Our subscription terms say: "${stop(f.subscriptionTerms)}"` : null);
      const charge = has(f.renewalDate) ? `The disputed charge is the renewal of ${f.renewalDate}.` : "";
      let cancel = "";
      if (f.cancelStatus === "none_before") {
        cancel = "We have no cancellation request from the customer before this charge.";
      } else if (f.cancelStatus === "after_charge" || has(f.cancelDate)) {
        const after = f.cancelDay !== null && f.renewalDay !== null && f.cancelDay > f.renewalDay;
        cancel = has(f.cancelDate)
          ? `The customer cancelled on ${f.cancelDate}${after || f.cancelStatus === "after_charge" ? ", after this charge was made" : ""}.`
          : "The customer cancelled after this charge was made.";
      }
      p.push([charge, cancel].filter(Boolean).join(" ") || null);
      p.push(policy);
      p.push(shipping || null);
      p.push(historySentence(f, true));
      p.push(notes);
      break;
    }
    case "duplicate": {
      if (has(f.otherOrderNumber)) {
        const when = has(f.otherOrderDate) ? `, placed on ${f.otherOrderDate}` : "";
        p.push(`The other charge is for order ${f.otherOrderNumber}${when}, which is a separate purchase.`);
      }
      p.push(has(f.orderDifferences) ? `The two orders differ: ${stop(f.orderDifferences)}` : null);
      p.push(shipping || null);
      p.push(refundSentences(f).join(" ") || null);
      p.push(historySentence(f));
      p.push(notes);
      break;
    }
    case "general": {
      p.push("The bank's notice did not say what the cardholder is unhappy with, so the full order is set out below.");
      p.push(shipping || null);
      p.push(paymentSentence(f));
      p.push(has(f.productDescription) ? `The product page described the item as: "${stop(f.productDescription)}"` : null);
      p.push(policy);
      p.push(refundSentences(f).join(" ") || null);
      p.push(historySentence(f));
      p.push(notes);
      break;
    }
  }
  return p.filter((x): x is string => !!x);
}

export interface LetterResult {
  kind: LetterKind;
  reasonLabel: string;
  subject: string;
  letter: string;
  checklist: ChecklistItem[];
  /** Short prompts about what's missing, most useful first. */
  tips: string[];
}

const STORE_PLACEHOLDER = "[your store name]";
const ORDER_PLACEHOLDER = "[order number]";

export function generateLetter(input: Partial<LetterInput>): LetterResult {
  const option = reasonOption(input.reason) ?? reasonOption(LETTER_DEFAULTS.reason)!;
  const kind = option.kind;
  const inquiry = input.inquiry === true;
  const f = readFacts(input);
  const store = f.storeName || STORE_PLACEHOLDER;
  const order = f.orderNumber || ORDER_PLACEHOLDER;
  const checklist = checklistFor(kind, f);

  const subject = `${inquiry ? "Inquiry" : "Chargeback"} response: order ${order}${has(f.amount) ? `, ${f.amount}` : ""} (${option.label})`;

  const who = f.customerName || "The cardholder";
  const what = has(f.items) ? ` for ${f.items}` : "";
  const on = has(f.orderDate) ? ` on ${f.orderDate}` : "";
  const total = has(f.amount) ? `, a total of ${f.amount}` : "";
  const facts = `${who} placed order ${order} with ${store}${on}${what}${total}.`;

  const opening = inquiry
    ? `${store} is answering this inquiry about order ${order}. ${summaryFor(kind, f)} The details are below, and we ask that the inquiry be closed without a chargeback.`
    : `${store} disputes this chargeback and asks that it be reversed. ${summaryFor(kind, f)}`;

  const attach = checklist.filter((c) => c.have !== false).map((c) => `- ${c.attachAs ?? c.item}`);
  const closing = inquiry
    ? "We're happy to help the cardholder directly if anything about the order is unclear."
    : `For these reasons, we ask that the chargeback be reversed in ${store}'s favour.`;
  const contact = has(f.supportEmail) ? `If you need anything else, contact us at ${f.supportEmail}.` : null;

  const parts: Array<string | null> = [
    "To the dispute team,",
    `Re: ${subject}`,
    opening,
    facts,
    ...bodyFor(kind, f),
    attach.length ? `Attached:\n${attach.join("\n")}` : null,
    [closing, contact].filter(Boolean).join(" "),
    `Sincerely,\n${store}${has(f.supportEmail) ? `\n${f.supportEmail}` : ""}`,
  ];
  const letter = parts.filter((x): x is string => !!x).join("\n\n");

  const tips: string[] = [];
  if (!f.storeName) tips.push("Add your store name.");
  if (!f.orderNumber) tips.push("Add the order number so the bank can match the letter to the dispute.");
  const strongest = checklist.find((c) => c.have === false);
  if (strongest) tips.push(`Missing: ${strongest.item.toLowerCase()}. ${strongest.why}`);
  if (kind === "not_received" && !has(f.trackingNumber)) {
    tips.push("Without tracking, a not-received dispute is hard to win. On small orders, accepting may cost less.");
  }
  if ((kind === "fraudulent" || kind === "unrecognized") && (f.avs === "no_match" || f.cvv === "no_match")) {
    tips.push("A failed AVS or CVV check is left out of the letter, but the bank can see it. Weigh that before fighting.");
  }
  if (kind === "credit_not_processed" && f.returnStatus === "returned_refunded" && !has(f.refundDate)) {
    tips.push("Add the refund date: it's the evidence that usually decides this kind of dispute.");
  }

  return { kind, reasonLabel: option.label, subject, letter, checklist, tips };
}
