// Card-network reason codes: the "10.4" or "4853" in a dispute email. Shopify
// groups them into its own reasons (DisputeReason); this map explains the
// network's code in plain words, links it to the guide for that reason, and
// powers the public /reason-codes pages. Client-safe: plain data.
//
// Written from memory of the networks' published rules. Every entry is
// `reviewed: false` until the owner proofreads it against the current Visa,
// Mastercard, American Express and Discover rule books. Until then its page
// stays up for visitors but is kept out of search: noindex, left out of the
// sitemap, and no FAQ rich-result data (networkCodeIndexable).

import { articleData, breadcrumbData, jsonLd } from "../seo";
import type { DisputeReason } from "./types";

export type CardNetwork = "visa" | "mastercard" | "amex" | "discover";

export const NETWORK_NAMES: Record<CardNetwork, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
};

export const NETWORK_ORDER: CardNetwork[] = ["visa", "mastercard", "amex", "discover"];

export interface NetworkCode {
  network: CardNetwork;
  /** As the network writes it: "10.4", "4853", "F29", "UA02". */
  code: string;
  /** URL slug: "visa-10-4". */
  slug: string;
  /** The network's own name for the code. */
  name: string;
  /** Plain-English title for merchants. */
  title: string;
  /** What the cardholder told their bank. */
  claim: string;
  /** The Shopify reasons this code usually shows up as, most common first. */
  reasons: DisputeReason[];
  /** Slug of the matching guide in app/lib/guides.ts. */
  guide: string;
  /** Evidence that wins it, most important first. */
  evidence: string[];
  /** Anything special about this code (can't be fought, a special rule…). */
  note?: string;
  /** False until the owner has checked the wording against the network's rules. */
  reviewed: boolean;
}

type Entry = Omit<NetworkCode, "slug" | "reviewed">;

const FRAUD_EVIDENCE = [
  "AVS and CVV results that matched (street, postal code and security code)",
  "Proof of delivery to the cardholder's billing address, or to an address they used before",
  "Earlier orders from the same customer that they paid for and didn't dispute",
  "The purchase IP address and, if they signed in, their customer account",
  "Emails or messages from the customer about the order",
];

const NOT_RECEIVED_EVIDENCE = [
  "Carrier tracking that shows delivered, with the date and the city",
  "The shipping address matches the one the customer typed at checkout",
  "For digital goods: proof of download or sign-in after the purchase",
  "Your shipping policy, as published when they bought",
  "Messages where the customer confirms they got it",
];

const NOT_AS_DESCRIBED_EVIDENCE = [
  "The product page and description as it was when they bought",
  "Your refund policy, and that the customer didn't follow it (no return started)",
  "Proof of delivery",
  "Messages where you offered a return, exchange or fix",
];

const CREDIT_EVIDENCE = [
  "The refund, if you already gave one: date and amount",
  "Your refund or cancellation policy, as published when they bought",
  "Why no credit was due: no return received, returned item used or late",
  "Messages with the customer about the return or cancellation",
];

const RECURRING_EVIDENCE = [
  "Your subscription and cancellation terms, shown at checkout",
  "That the customer didn't cancel before this charge (or cancelled after it)",
  "Renewal reminder emails and proof they used the service after the charge",
  "Earlier renewals they paid without disputing",
];

const PROCESSING_EVIDENCE = [
  "The order and the charge, with amount, currency and date",
  "Proof the charge matches what the customer agreed to pay",
  "Any refund or credit you already issued",
];

const DUPLICATE_EVIDENCE = [
  "That each charge is for a different order, with its own items and date",
  "Or, for one order charged twice, the refund of the second charge",
  "If the customer says they paid another way: proof that payment was for something else",
];

const ENTRIES: Entry[] = [
  // --- Visa (Visa Claims Resolution) ----------------------------------------
  {
    network: "visa",
    code: "10.4",
    name: "Other Fraud: Card-Absent Environment",
    title: "Fraud: online purchase the cardholder says they didn't make",
    claim: "The cardholder says they didn't authorize or take part in an online (card-not-present) purchase.",
    reasons: ["FRAUDULENT", "UNRECOGNIZED"],
    guide: "fraudulent",
    evidence: FRAUD_EVIDENCE,
    note: "Visa's Compelling Evidence 3.0 rule can shift liability back to the cardholder's bank: at least two earlier orders on the same card, 120 to 365 days before the dispute, that weren't disputed or reported as fraud and share data with the disputed order (at least two of IP address, device, shipping address, customer account; one of them the IP address or device).",
  },
  {
    network: "visa",
    code: "10.5",
    name: "Visa Fraud Monitoring Program",
    title: "Fraud flagged by Visa's monitoring program",
    claim: "Visa placed the merchant in its fraud monitoring program and the issuer is charging back a fraudulent transaction under it.",
    reasons: ["FRAUDULENT"],
    guide: "fraudulent",
    evidence: ["Proof the transaction isn't one Visa identified under the program", "Proof the transaction was already refunded or charged back"],
    note: "Most of these can't be won: Visa's program assigns the liability. Check with Shopify support before spending time on a response.",
  },
  {
    network: "visa",
    code: "12.1",
    name: "Late Presentment",
    title: "The charge was processed too late",
    claim: "The issuer says the charge was sent for settlement after Visa's time limit.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The authorization and settlement dates of the charge", ...PROCESSING_EVIDENCE.slice(1)],
  },
  {
    network: "visa",
    code: "12.3",
    name: "Incorrect Currency",
    title: "Charged in the wrong currency",
    claim: "The cardholder says they were charged in a different currency than the one shown at checkout.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The currency shown at checkout and on the order confirmation", ...PROCESSING_EVIDENCE],
  },
  {
    network: "visa",
    code: "12.4",
    name: "Incorrect Account Number",
    title: "Charged to the wrong card number",
    claim: "The issuer says the charge was processed to a card number that isn't the cardholder's.",
    reasons: ["INCORRECT_ACCOUNT_DETAILS"],
    guide: "incorrect-account-details",
    evidence: ["The payment record showing the card the customer entered", "That the charge was authorized on that card", "Any refund already issued"],
  },
  {
    network: "visa",
    code: "12.5",
    name: "Incorrect Amount",
    title: "Charged the wrong amount",
    claim: "The cardholder says the amount charged differs from what they agreed to pay.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The order total the customer saw and accepted at checkout, with shipping and taxes", ...PROCESSING_EVIDENCE.slice(1)],
  },
  {
    network: "visa",
    code: "12.6.1",
    name: "Duplicate Processing",
    title: "Charged twice for the same purchase",
    claim: "The cardholder says the same purchase was charged more than once.",
    reasons: ["DUPLICATE"],
    guide: "duplicate-charge",
    evidence: DUPLICATE_EVIDENCE,
  },
  {
    network: "visa",
    code: "12.6.2",
    name: "Paid by Other Means",
    title: "Paid another way, but the card was charged too",
    claim: "The cardholder says they paid for the purchase another way (another card, cash, PayPal) and the card was charged as well.",
    reasons: ["DUPLICATE"],
    guide: "duplicate-charge",
    evidence: DUPLICATE_EVIDENCE,
  },
  {
    network: "visa",
    code: "12.7",
    name: "Invalid Data",
    title: "The authorization data was wrong",
    claim: "The issuer says the authorization was obtained with invalid or incorrect data.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The payment record and authorization for the charge", ...PROCESSING_EVIDENCE.slice(1)],
  },
  {
    network: "visa",
    code: "13.1",
    name: "Merchandise/Services Not Received",
    title: "The customer says the order never arrived",
    claim: "The cardholder says they didn't receive what they paid for by the agreed date.",
    reasons: ["PRODUCT_NOT_RECEIVED"],
    guide: "product-not-received",
    evidence: NOT_RECEIVED_EVIDENCE,
  },
  {
    network: "visa",
    code: "13.2",
    name: "Cancelled Recurring Transaction",
    title: "Charged for a subscription the customer cancelled",
    claim: "The cardholder says they cancelled a recurring payment, or were never told it would renew, and were still charged.",
    reasons: ["SUBSCRIPTION_CANCELLED"],
    guide: "subscription-cancelled",
    evidence: RECURRING_EVIDENCE,
  },
  {
    network: "visa",
    code: "13.3",
    name: "Not as Described or Defective Merchandise/Services",
    title: "The item was not as described, or arrived broken",
    claim: "The cardholder says what arrived didn't match the description, or was damaged or defective, and they tried to return it or resolve it.",
    reasons: ["PRODUCT_UNACCEPTABLE"],
    guide: "product-unacceptable",
    evidence: NOT_AS_DESCRIBED_EVIDENCE,
  },
  {
    network: "visa",
    code: "13.5",
    name: "Misrepresentation",
    title: "The customer says the offer was misleading",
    claim: "The cardholder says the terms of the sale were misrepresented, for example a free trial or the way the product was advertised.",
    reasons: ["PRODUCT_UNACCEPTABLE", "SUBSCRIPTION_CANCELLED"],
    guide: "product-unacceptable",
    evidence: [
      "The product page, ad or offer exactly as the customer saw it",
      "The terms shown at checkout, including any trial or renewal terms",
      "Proof the customer agreed to those terms",
      "Messages with the customer",
    ],
  },
  {
    network: "visa",
    code: "13.6",
    name: "Credit Not Processed",
    title: "The customer is waiting for a refund",
    claim: "The cardholder says they returned the item or were promised a refund, and the credit never arrived.",
    reasons: ["CREDIT_NOT_PROCESSED"],
    guide: "credit-not-processed",
    evidence: CREDIT_EVIDENCE,
  },
  {
    network: "visa",
    code: "13.7",
    name: "Cancelled Merchandise/Services",
    title: "The customer cancelled or returned the order",
    claim: "The cardholder says they cancelled the order or returned the item and weren't credited.",
    reasons: ["CREDIT_NOT_PROCESSED", "SUBSCRIPTION_CANCELLED"],
    guide: "credit-not-processed",
    evidence: CREDIT_EVIDENCE,
  },

  // --- Mastercard -------------------------------------------------------------
  {
    network: "mastercard",
    code: "4837",
    name: "No Cardholder Authorization",
    title: "Fraud: the cardholder says they didn't make the purchase",
    claim: "The cardholder says they didn't authorize or take part in the purchase.",
    reasons: ["FRAUDULENT"],
    guide: "fraudulent",
    evidence: FRAUD_EVIDENCE,
  },
  {
    network: "mastercard",
    code: "4863",
    name: "Cardholder Does Not Recognize: Potential Fraud",
    title: "The cardholder doesn't recognize the charge",
    claim: "The cardholder doesn't recognize the charge on their statement and suspects it may be fraud.",
    reasons: ["UNRECOGNIZED", "FRAUDULENT"],
    guide: "unrecognized-charge",
    evidence: [
      "Your store name, order number and what was bought, so they can recognize it",
      "How your store name appears on card statements",
      ...FRAUD_EVIDENCE.slice(0, 3),
    ],
  },
  {
    network: "mastercard",
    code: "4853",
    name: "Cardholder Dispute",
    title: "Cardholder dispute: not received, not as described, cancelled or not refunded",
    claim: "A catch-all for disputes with the merchant: the order didn't arrive, wasn't as described, was cancelled, or wasn't refunded. Shopify's reason tells you which.",
    reasons: ["PRODUCT_NOT_RECEIVED", "PRODUCT_UNACCEPTABLE", "CREDIT_NOT_PROCESSED", "SUBSCRIPTION_CANCELLED"],
    guide: "general-dispute",
    evidence: [
      "Check the reason Shopify shows on the dispute: it tells you which claim this is",
      "Not received: carrier tracking showing delivered",
      "Not as described: the product page and your refund policy",
      "Cancelled or not refunded: your cancellation terms, and any refund already given",
      "Messages with the customer",
    ],
  },
  {
    network: "mastercard",
    code: "4855",
    name: "Goods or Services Not Provided",
    title: "The customer says the order never arrived",
    claim: "The cardholder says they didn't receive what they paid for. Newer Mastercard disputes use 4853 for this.",
    reasons: ["PRODUCT_NOT_RECEIVED"],
    guide: "product-not-received",
    evidence: NOT_RECEIVED_EVIDENCE,
  },
  {
    network: "mastercard",
    code: "4841",
    name: "Cancelled Recurring or Digital Goods Transactions",
    title: "Charged for a subscription the customer cancelled",
    claim: "The cardholder says they cancelled a recurring payment, or a digital goods purchase, and were still charged.",
    reasons: ["SUBSCRIPTION_CANCELLED"],
    guide: "subscription-cancelled",
    evidence: RECURRING_EVIDENCE,
  },
  {
    network: "mastercard",
    code: "4834",
    name: "Point-of-Interaction Error",
    title: "A processing error: charged twice, wrong amount or paid another way",
    claim: "The cardholder says there was a processing error: a duplicate charge, the wrong amount or currency, a late charge, or they paid another way.",
    reasons: ["DUPLICATE", "GENERAL"],
    guide: "duplicate-charge",
    evidence: [...DUPLICATE_EVIDENCE, "The order total and currency the customer accepted at checkout"],
  },
  {
    network: "mastercard",
    code: "4808",
    name: "Authorization-Related Chargeback",
    title: "The charge wasn't properly authorized",
    claim: "The issuer says the charge was processed without a valid authorization, or after it was declined.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The approved authorization for the charge, with its date and amount", ...PROCESSING_EVIDENCE.slice(1)],
  },
  {
    network: "mastercard",
    code: "4860",
    name: "Credit Not Processed",
    title: "The customer is waiting for a refund",
    claim: "The cardholder says they were owed a refund that never arrived. Newer Mastercard disputes use 4853 for this.",
    reasons: ["CREDIT_NOT_PROCESSED"],
    guide: "credit-not-processed",
    evidence: CREDIT_EVIDENCE,
  },

  // --- American Express -------------------------------------------------------
  {
    network: "amex",
    code: "F29",
    name: "Card Not Present",
    title: "Fraud: online purchase the card member says they didn't make",
    claim: "The card member says they didn't authorize an online or phone purchase.",
    reasons: ["FRAUDULENT"],
    guide: "fraudulent",
    evidence: FRAUD_EVIDENCE,
  },
  {
    network: "amex",
    code: "F24",
    name: "No Card Member Authorization",
    title: "Fraud: the card member says they didn't authorize the charge",
    claim: "The card member says they didn't authorize the charge.",
    reasons: ["FRAUDULENT"],
    guide: "fraudulent",
    evidence: FRAUD_EVIDENCE,
  },
  {
    network: "amex",
    code: "C08",
    name: "Goods/Services Not Received or Only Partially Received",
    title: "The customer says the order never arrived, or only part of it",
    claim: "The card member says they didn't receive what they paid for, or only part of it.",
    reasons: ["PRODUCT_NOT_RECEIVED"],
    guide: "product-not-received",
    evidence: NOT_RECEIVED_EVIDENCE,
  },
  {
    network: "amex",
    code: "C28",
    name: "Cancelled Recurring Billing",
    title: "Charged for a subscription the customer cancelled",
    claim: "The card member says they cancelled a recurring billing arrangement and were still charged.",
    reasons: ["SUBSCRIPTION_CANCELLED"],
    guide: "subscription-cancelled",
    evidence: RECURRING_EVIDENCE,
  },
  {
    network: "amex",
    code: "C31",
    name: "Goods/Services Not as Described",
    title: "The item was not as described",
    claim: "The card member says what they got doesn't match what was described or agreed.",
    reasons: ["PRODUCT_UNACCEPTABLE"],
    guide: "product-unacceptable",
    evidence: NOT_AS_DESCRIBED_EVIDENCE,
  },
  {
    network: "amex",
    code: "C32",
    name: "Goods/Services Damaged or Defective",
    title: "The item arrived damaged or defective",
    claim: "The card member says what they got was damaged or defective.",
    reasons: ["PRODUCT_UNACCEPTABLE"],
    guide: "product-unacceptable",
    evidence: NOT_AS_DESCRIBED_EVIDENCE,
  },
  {
    network: "amex",
    code: "C02",
    name: "Credit Not Processed",
    title: "The customer is waiting for a refund",
    claim: "The card member says they were owed a credit that never arrived.",
    reasons: ["CREDIT_NOT_PROCESSED"],
    guide: "credit-not-processed",
    evidence: CREDIT_EVIDENCE,
  },
  {
    network: "amex",
    code: "P05",
    name: "Incorrect Charge Amount",
    title: "Charged the wrong amount",
    claim: "The card member says the amount charged differs from what they agreed to pay.",
    reasons: ["GENERAL"],
    guide: "general-dispute",
    evidence: ["The order total the customer saw and accepted at checkout, with shipping and taxes", ...PROCESSING_EVIDENCE.slice(1)],
  },
  {
    network: "amex",
    code: "P08",
    name: "Duplicate Charge",
    title: "Charged twice for the same purchase",
    claim: "The card member says the same purchase was charged more than once.",
    reasons: ["DUPLICATE"],
    guide: "duplicate-charge",
    evidence: DUPLICATE_EVIDENCE,
  },

  // --- Discover ---------------------------------------------------------------
  {
    network: "discover",
    code: "UA02",
    name: "Fraud: Card Not Present Transaction",
    title: "Fraud: online purchase the cardholder says they didn't make",
    claim: "The cardholder says they didn't authorize an online or phone purchase.",
    reasons: ["FRAUDULENT"],
    guide: "fraudulent",
    evidence: FRAUD_EVIDENCE,
  },
  {
    network: "discover",
    code: "AA",
    name: "Does Not Recognize",
    title: "The cardholder doesn't recognize the charge",
    claim: "The cardholder doesn't recognize the charge on their statement.",
    reasons: ["UNRECOGNIZED"],
    guide: "unrecognized-charge",
    evidence: [
      "Your store name, order number and what was bought, so they can recognize it",
      "How your store name appears on card statements",
      ...FRAUD_EVIDENCE.slice(0, 3),
    ],
  },
  {
    network: "discover",
    code: "RG",
    name: "Non-Receipt of Goods, Services or Cash",
    title: "The customer says the order never arrived",
    claim: "The cardholder says they didn't receive what they paid for.",
    reasons: ["PRODUCT_NOT_RECEIVED"],
    guide: "product-not-received",
    evidence: NOT_RECEIVED_EVIDENCE,
  },
  {
    network: "discover",
    code: "RM",
    name: "Quality Discrepancies",
    title: "The item was not as described, or of poor quality",
    claim: "The cardholder says what they got was not as described or of unacceptable quality.",
    reasons: ["PRODUCT_UNACCEPTABLE"],
    guide: "product-unacceptable",
    evidence: NOT_AS_DESCRIBED_EVIDENCE,
  },
  {
    network: "discover",
    code: "RN2",
    name: "Credit Not Received",
    title: "The customer is waiting for a refund",
    claim: "The cardholder says they were owed a credit that never arrived.",
    reasons: ["CREDIT_NOT_PROCESSED"],
    guide: "credit-not-processed",
    evidence: CREDIT_EVIDENCE,
  },
  {
    network: "discover",
    code: "DP",
    name: "Duplicate Processing",
    title: "Charged twice for the same purchase",
    claim: "The cardholder says the same purchase was charged more than once.",
    reasons: ["DUPLICATE"],
    guide: "duplicate-charge",
    evidence: DUPLICATE_EVIDENCE,
  },
];

export function codeSlug(network: CardNetwork, code: string): string {
  return `${network}-${code.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

export const NETWORK_CODES: NetworkCode[] = ENTRIES.map((e) => ({ ...e, slug: codeSlug(e.network, e.code), reviewed: false }));

export function networkCodeBySlug(slug: string | undefined): NetworkCode | undefined {
  return NETWORK_CODES.find((c) => c.slug === slug);
}

const NETWORK_WORDS: Array<[RegExp, CardNetwork]> = [
  [/\bvisa\b/, "visa"],
  [/\b(master\s*card|mastercard|mc)\b/, "mastercard"],
  [/\b(american\s*express|amex)\b/, "amex"],
  [/\b(discover(\s*card)?)\b/, "discover"],
];

/** "Visa", "visa", "VISA Debit", "Mastercard"… (Shopify's card brand) to a network. Null when unknown. */
export function networkFromBrand(brand: string | null | undefined): CardNetwork | null {
  const b = (brand ?? "").toLowerCase();
  for (const [re, network] of NETWORK_WORDS) if (re.test(b)) return network;
  return null;
}

/**
 * Finds a code from what a merchant pastes or Shopify stores: "10.4",
 * "Visa 10.4", "4853", "MC 4853", "Amex F29", "visa-10-4". The network can be
 * passed separately (from the card brand); a network named in the text wins.
 * Null when nothing matches.
 */
export function lookupNetworkCode(input: string | null | undefined, network?: CardNetwork | string | null): NetworkCode | null {
  const raw = (input ?? "").trim().toLowerCase();
  if (!raw) return null;
  const bySlug = networkCodeBySlug(raw);
  if (bySlug) return bySlug;
  // A network passed in (from the card brand) is a hint: codes are written
  // differently per network, so a "10.4" on a card Shopify calls something
  // else is still Visa's. A network named in the text is taken at its word.
  const hint: CardNetwork | null = network
    ? NETWORK_ORDER.includes(network as CardNetwork)
      ? (network as CardNetwork)
      : networkFromBrand(network)
    : null;
  let named: CardNetwork | null = null;
  let rest = raw;
  for (const [re, n] of NETWORK_WORDS) {
    if (re.test(rest)) {
      named = n;
      rest = rest.replace(re, " ");
    }
  }
  // "code 10.4", "reason code: 4853", "(F29)".
  const tokens = rest
    .replace(/\b(reason|code|dispute|chargeback)\b/g, " ")
    .split(/[\s,:;()#/]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, "").toUpperCase())
    // "10-4" and "12-6-1", as in URLs, are Visa's "10.4" and "12.6.1".
    .map((t) => (/^\d{2}(-\d){1,2}$/.test(t) ? t.replace(/-/g, ".") : t))
    .filter(Boolean);
  for (const token of tokens) {
    const matches = NETWORK_CODES.filter((c) => c.code === token);
    const hit = named
      ? matches.find((c) => c.network === named)
      : (hint && matches.find((c) => c.network === hint)) || matches[0];
    if (hit) return hit;
  }
  return null;
}

/** Codes grouped by network, in display order. */
export function codesByNetwork(): Array<{ network: CardNetwork; name: string; codes: NetworkCode[] }> {
  return NETWORK_ORDER.map((network) => ({
    network,
    name: NETWORK_NAMES[network],
    codes: NETWORK_CODES.filter((c) => c.network === network),
  }));
}

/** "Visa 10.4" */
export function codeLabel(c: NetworkCode): string {
  return `${NETWORK_NAMES[c.network]} ${c.code}`;
}

/** What every code page says about deadlines: Shopify's date is the one that counts. */
export const DEADLINE_NOTE =
  "Shopify shows a response deadline on the dispute page and in its email, usually 7 to 21 days after the dispute opens. The card network's own time limits are longer, but Shopify's date is the one that counts: after it, Shopify can't send your evidence and the dispute is closed as lost.";

/** When the reason-code pages were first published and last changed (YYYY-MM-DD): sitemap lastmod and Article dates. */
export const REASON_CODES_PUBLISHED = "2026-12-10";
export const REASON_CODES_UPDATED = "2026-12-10";

/** Whether a code's page may be indexed and offered as a rich answer: only once the owner has checked it. */
export function networkCodeIndexable(c: Pick<NetworkCode, "reviewed">): boolean {
  return c.reviewed;
}

/**
 * schema.org Article and BreadcrumbList for a code page, plus its FAQ once the
 * code is reviewed. "<" is escaped so the JSON can't close its script tag.
 */
export function networkCodeJsonLd(c: NetworkCode, url: string, origin: string): string {
  const label = codeLabel(c);
  const strip = <T extends Record<string, unknown>>({ "@context": _context, ...rest }: T) => rest;
  const article = articleData({
    title: `${label} chargeback: ${c.name}`,
    description: c.claim,
    url,
    origin,
    published: REASON_CODES_PUBLISHED,
    modified: REASON_CODES_UPDATED,
  });
  const crumbs = breadcrumbData(origin, [
    { name: "Reason codes", path: "/reason-codes" },
    { name: label, path: `/reason-codes/${c.slug}` },
  ]);
  return jsonLd({
    "@context": "https://schema.org",
    "@graph": [
      strip(article),
      strip(crumbs),
      ...(networkCodeIndexable(c) ? [networkCodeFaq(c)] : []),
    ],
  });
}

function networkCodeFaq(c: NetworkCode) {
  const label = codeLabel(c);
  return {
    "@type": "FAQPage",
    mainEntity: [
      { q: `What does ${label} mean?`, a: `${c.title}. ${c.claim}` },
      { q: `What evidence wins a ${label} dispute?`, a: c.evidence.join(". ") + "." },
      { q: `How long do I have to respond to a ${label} dispute on Shopify?`, a: DEADLINE_NOTE },
    ].map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
}
