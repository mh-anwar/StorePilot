// The free "Should I fight it?" tool (/tools/should-i-fight). The visitor picks
// the dispute reason, the amount, and ticks the evidence they have; the answer
// comes from the same code that scores real disputes in the app
// (app/lib/disputes/evidence.ts). Ticks become a made-up order snapshot, and
// assess() scores it, so the checklist, weights, thresholds and the small-amount
// rule can never drift from the product. Pure and client-safe: the page
// recomputes in the browser as boxes are ticked, and from GET params without JS.

import { assess, checklistFor, formatMoney, reasonLabel } from "./disputes/evidence";
import {
  DISPUTE_REASONS,
  type DisputeReason,
  type EvidenceItem,
  type EvidenceStatus,
  type OrderSnapshot,
  type Recommendation,
  type RemoteDispute,
} from "./disputes/types";
import { CURRENCIES, parseReason } from "./letter-tool";

/** StorePilot's default minimum amount worth fighting (Shop.minFightAmountCents in prisma/schema.prisma). */
export const DEFAULT_MIN_FIGHT_CENTS = 2000;

export type OrderKind = "shipped" | "digital" | "not_shipped";

export const ORDER_KINDS: Array<{ value: OrderKind; label: string }> = [
  { value: "shipped", label: "Physical goods I shipped" },
  { value: "digital", label: "Digital product, gift card or service" },
  { value: "not_shipped", label: "Physical goods I haven't shipped" },
];

export interface FightInput {
  reason: DisputeReason;
  inquiry: boolean;
  /** Disputed amount in the currency's main unit (dollars, euros). */
  amount: number;
  currency: string;
  order: OrderKind;
  /** Evidence keys the visitor ticked (EvidenceItem.key values). */
  have: string[];
}

export const FIGHT_DEFAULTS: FightInput = {
  reason: "FRAUDULENT",
  inquiry: false,
  amount: 85,
  currency: "USD",
  order: "shipped",
  have: [],
};

// --- what each evidence key means for the visitor --------------------------------

interface KeyCopy {
  /** The checkbox: what ticking it says. */
  question: string;
  /** How to get it, shown when it's missing or weak. */
  howTo: string;
}

/**
 * One entry per EvidenceItem.key that checklistFor can return, plus the extra
 * items it adds when a pack has that data. test/unit/should-i-fight.test.ts fails
 * if evidence.ts grows a key that isn't described here.
 */
export const KEY_COPY: Record<string, KeyCopy> = {
  delivery: {
    question: "The carrier shows it delivered, with a date",
    howTo:
      "Open the tracking page from the order's fulfillment in Shopify and screenshot the delivered scan with its date. If the carrier shows no delivery, ask them for proof of delivery.",
  },
  tracking: {
    question: "You have a tracking number",
    howTo:
      "Add it to the order's fulfillment in Shopify so it's on record, and include the carrier's tracking link in your response.",
  },
  address_match: {
    question: "It shipped to the cardholder's billing address",
    howTo:
      "Compare the shipping and billing addresses on the order. If they differ for a good reason (a gift, a work address), say so in your letter.",
  },
  avs: {
    question: "The address check (AVS) was a full match",
    howTo:
      "It's in the order's payment details in Shopify. A failed or missing result can't be changed later; lean on the other points instead.",
  },
  cvv: {
    question: "The security code (CVV) matched",
    howTo: "It's in the order's payment details in Shopify. If it didn't match or wasn't checked, there's nothing to add.",
  },
  history: {
    question: "The customer has 2 or more earlier orders they didn't dispute",
    howTo: "Search your orders for the customer's email. Earlier paid orders that weren't disputed are worth listing.",
  },
  ip: {
    question: "You know the IP address the order was placed from",
    howTo:
      "The order's fraud analysis in Shopify shows where it was placed from. On its own it's supporting evidence, not proof.",
  },
  refund_policy: {
    question: "Your refund policy is published on your store",
    howTo:
      "Publish it in Shopify under Settings > Policies and link it in your store's footer. For this dispute, only a policy that was on your store when the customer bought counts.",
  },
  shipping_policy: {
    question: "Your shipping policy is published on your store",
    howTo:
      "Publish it in Shopify under Settings > Policies, including what happens once a carrier marks a parcel delivered.",
  },
  terms: {
    question: "Your terms of service (with cancellation terms) are published",
    howTo:
      "Publish them in Shopify under Settings > Policies. For subscriptions, say when renewals happen and how to cancel.",
  },
  product: {
    question: "The order shows exactly what was sold (SKU, size or variant)",
    howTo: "Screenshot the product page as the customer saw it: the description, photos, size and variant.",
  },
  digital_delivery: {
    question: "The order is fulfilled and you can show the customer got it",
    howTo:
      "Mark the order fulfilled in Shopify and keep proof of access: the email with the download link or code, download logs, or account logins.",
  },
  refund: {
    question: "You already refunded the order in full",
    howTo:
      "Only if you really did. The refund record on the order is then the strongest evidence there is. Don't refund now: the customer already has the money back.",
  },
  communication: {
    question: "You have emails or messages with the customer about the order",
    howTo: "Find them in your inbox or chat app and add the key ones, with dates, to your response.",
  },
  risk: {
    question: "Shopify's fraud analysis rated the order low risk",
    howTo: "Open the order's fraud analysis in Shopify. A low risk rating supports that the real cardholder ordered.",
  },
  returns: {
    question: "The customer never started a return",
    howTo:
      "Check the order for returns. If one is still open, finish it (refund or decline with a reason) before you respond.",
  },
};

const FRAUD_REASONS: DisputeReason[] = ["FRAUDULENT", "UNRECOGNIZED", "DEBIT_NOT_AUTHORIZED"];

/** Items checklistFor only adds when the pack has that data, offered as optional ticks. */
function extraKeys(reason: DisputeReason): string[] {
  const extras = ["communication"];
  if (FRAUD_REASONS.includes(reason)) extras.push("risk");
  if (reason === "PRODUCT_UNACCEPTABLE" || reason === "CREDIT_NOT_PROCESSED") extras.push("returns");
  // Any reason: a full refund already made is a clear win in assess().
  extras.push("refund");
  return extras;
}

// --- ticks to a made-up order ----------------------------------------------------

// A fixed date keeps the result the same on the server and in the browser.
const NOW = new Date("2026-12-01T12:00:00Z");
const LONG_POLICY =
  "This is the published policy text. It is long enough to count as a real policy, which is what StorePilot checks for.";

const HOME = {
  name: "Sample Customer",
  address1: "1 Sample Street",
  address2: null,
  city: "Springfield",
  province: "IL",
  zip: "62704",
  country: "United States",
  countryCode: "US",
} as OrderSnapshot["billingAddress"];
const ELSEWHERE = { ...HOME!, address1: "99 Other Road", zip: "10001", city: "New York", province: "NY" };

export function toCents(amount: number): number {
  return Number.isFinite(amount) && amount > 0 ? Math.round(Math.min(amount, 1_000_000) * 100) : 0;
}

/** The dispute and order that the visitor's answers describe. */
export function snapshotFor(input: FightInput): { dispute: RemoteDispute; snapshot: OrderSnapshot; merchantNotes: string | null } {
  const has = (k: string) => input.have.includes(k);
  const cents = toCents(input.amount);
  const physical = input.order !== "digital";
  const fulfilled = input.order === "shipped" || (input.order === "digital" && (has("digital_delivery") || has("delivery")));
  const delivered = input.order !== "not_shipped" && has("delivery");

  const snapshot: OrderSnapshot = {
    orderId: "gid://shopify/Order/1",
    orderName: "#1001",
    createdAt: "2026-11-01T12:00:00Z",
    totalCents: cents,
    currencyCode: input.currency,
    sourceName: "web",
    tags: [],
    customer: {
      id: "gid://shopify/Customer/1",
      firstName: "Sample",
      lastName: "Customer",
      email: "customer@example.com",
      ordersCount: has("history") ? 3 : 1,
      totalSpentCents: cents * (has("history") ? 3 : 1),
      createdAt: null,
    },
    billingAddress: HOME,
    shippingAddress: physical ? (has("address_match") ? HOME : ELSEWHERE) : null,
    lineItems: [
      {
        title: "Item",
        variantTitle: has("product") ? "Medium / Olive" : null,
        sku: has("product") ? "SKU-1" : null,
        quantity: 1,
        unitPriceCents: cents,
        requiresShipping: physical,
      },
    ],
    payment: {
      gateway: "shopify_payments",
      cardBrand: "Visa",
      last4: "4242",
      avsResultCode: has("avs") ? "Y" : null,
      cvvResultCode: has("cvv") ? "M" : null,
      browserIp: has("ip") ? "203.0.113.7" : null,
    },
    fulfillments: fulfilled
      ? [
          {
            status: "SUCCESS",
            displayStatus: delivered ? "DELIVERED" : null,
            createdAt: "2026-11-02T12:00:00Z",
            deliveredAt: delivered ? "2026-11-05T12:00:00Z" : null,
            trackingCompany: has("tracking") ? "UPS" : null,
            trackingNumber: has("tracking") ? "1Z999AA10123456784" : null,
            trackingUrl: null,
            events: [],
          },
        ]
      : [],
    refunds: has("refund") ? [{ createdAt: "2026-11-10T12:00:00Z", amountCents: cents, note: null }] : [],
    policies: {
      refund: has("refund_policy") ? LONG_POLICY : null,
      shipping: has("shipping_policy") ? LONG_POLICY : null,
      terms: has("terms") ? LONG_POLICY : null,
    },
    risk: has("risk") ? { level: "LOW", recommendation: "ACCEPT", facts: [] } : undefined,
    returns: has("returns") ? [] : undefined,
  };

  const dispute: RemoteDispute = {
    id: "gid://shopify/ShopifyPaymentsDispute/1",
    evidenceId: null,
    type: input.inquiry ? "INQUIRY" : "CHARGEBACK",
    status: "NEEDS_RESPONSE",
    reason: input.reason,
    networkReasonCode: null,
    amountCents: cents,
    currencyCode: input.currency,
    initiatedAt: "2026-11-20T12:00:00Z",
    evidenceDueBy: null,
    evidenceSentOn: null,
    finalizedOn: null,
    order: { id: snapshot.orderId, name: snapshot.orderName },
  };

  return { dispute, snapshot, merchantNotes: has("communication") ? "Emails with the customer." : null };
}

function checklist(input: FightInput): EvidenceItem[] {
  const { dispute, snapshot, merchantNotes } = snapshotFor(input);
  return checklistFor(dispute, snapshot, { merchantNotes, now: NOW });
}

export interface Question {
  key: string;
  question: string;
  /** Share of the score when strong, in points of the reason's base checklist. */
  weight: number;
  /** False when the answer can't change it for this order (e.g. tracking on a digital order). */
  choice: boolean;
  /** Only counted when ticked (StorePilot adds these items when the order has that data). */
  extra: boolean;
}

/**
 * The checkboxes for a reason and order kind: every item in the real checklist,
 * then the optional extras. An item is a choice when ticking it changes its status.
 */
export function questionsFor(reason: DisputeReason, order: OrderKind): Question[] {
  const base: FightInput = { ...FIGHT_DEFAULTS, reason, order, have: [] };
  const items = checklist(base);
  const baseKeys = items.map((i) => i.key);
  const out: Question[] = items.map((i) => {
    const ticked = checklist({ ...base, have: [i.key] }).find((x) => x.key === i.key);
    return {
      key: i.key,
      question: KEY_COPY[i.key]?.question ?? i.label,
      weight: i.weight,
      choice: !!ticked && ticked.status !== i.status,
      extra: false,
    };
  });
  for (const key of extraKeys(reason)) {
    if (baseKeys.includes(key)) continue;
    const item = checklist({ ...base, have: [key] }).find((x) => x.key === key);
    out.push({ key, question: KEY_COPY[key]?.question ?? key, weight: item?.weight ?? 0, choice: true, extra: true });
  }
  return out;
}

export interface FightItem {
  key: string;
  label: string;
  status: EvidenceStatus;
  weight: number;
  howTo: string;
}

export interface FightResult {
  reason: DisputeReason;
  reasonLabel: string;
  amountText: string;
  score: number;
  recommendation: Recommendation;
  headline: string;
  /** Why, in StorePilot's words (the same sentences the app shows). */
  reasons: string[];
  items: FightItem[];
  /** Items that aren't strong, with how to get them, heaviest first. */
  gaps: FightItem[];
  /** The amount is under StorePilot's default minimum. */
  small: boolean;
}

const HEADLINES: Record<Recommendation, string> = {
  FIGHT: "Fight it",
  ACCEPT: "Accept it",
  REVIEW: "Your call",
};

export function cleanInput(input: FightInput): FightInput {
  const keys = new Set(questionsFor(input.reason, input.order).filter((q) => q.choice).map((q) => q.key));
  return { ...input, have: [...new Set(input.have)].filter((k) => keys.has(k)) };
}

export function decide(raw: FightInput): FightResult {
  const input = cleanInput(raw);
  const { dispute, snapshot, merchantNotes } = snapshotFor(input);
  const a = assess(dispute, snapshot, {
    minFightAmountCents: DEFAULT_MIN_FIGHT_CENTS,
    shopCurrencyCode: input.currency,
    merchantNotes,
    now: NOW,
  });
  const items: FightItem[] = a.checklist.map((i) => ({
    key: i.key,
    label: i.label,
    status: i.status,
    weight: i.weight,
    howTo: KEY_COPY[i.key]?.howTo ?? "",
  }));
  const gaps = items
    .filter((i) => i.status !== "strong")
    .sort((x, y) => y.weight - x.weight);
  return {
    reason: input.reason,
    reasonLabel: reasonLabel(input.reason),
    amountText: formatMoney(dispute.amountCents, input.currency),
    score: a.score,
    recommendation: a.recommendation,
    headline: HEADLINES[a.recommendation],
    // The app's sentence about the "Missing:" items is replaced by the gaps list.
    reasons: a.reasons.filter((r) => !r.startsWith("Missing: ")),
    items,
    gaps,
    small: dispute.amountCents > 0 && dispute.amountCents < DEFAULT_MIN_FIGHT_CENTS,
  };
}

// --- URL params ---------------------------------------------------------------

export function parseFightParams(params: URLSearchParams): FightInput {
  const reason = parseReason(params.get("reason")) ?? FIGHT_DEFAULTS.reason;
  const rawAmount = Number((params.get("amount") ?? "").replace(/[,\s$€£]/g, ""));
  const currency = (CURRENCIES as readonly string[]).includes(params.get("currency") ?? "")
    ? (params.get("currency") as string)
    : FIGHT_DEFAULTS.currency;
  const orderParam = params.get("order");
  const order = ORDER_KINDS.some((o) => o.value === orderParam) ? (orderParam as OrderKind) : FIGHT_DEFAULTS.order;
  const input: FightInput = {
    reason,
    inquiry: params.get("type") === "inquiry",
    amount: params.has("amount") && Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : FIGHT_DEFAULTS.amount,
    currency,
    order,
    have: params.getAll("have").slice(0, 40),
  };
  return cleanInput(input);
}

export function fightParams(input: FightInput): URLSearchParams {
  const p = new URLSearchParams();
  p.set("reason", input.reason);
  if (input.inquiry) p.set("type", "inquiry");
  p.set("amount", String(input.amount));
  p.set("currency", input.currency);
  p.set("order", input.order);
  for (const k of input.have) p.append("have", k);
  return p;
}

export const FIGHT_REASONS: DisputeReason[] = [...DISPUTE_REASONS];
