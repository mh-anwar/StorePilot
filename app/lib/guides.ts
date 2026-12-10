// Public guides: how to answer each kind of Shopify Payments chargeback.
// They're the search-engine entry point for merchants who just got a dispute
// email, and they follow the same checklists StorePilot scores against
// (app/lib/disputes/evidence.ts), so the advice and the product agree.
// Client-safe: plain data.

import { FIELD_LABELS } from "./disputes/evidence-input";
import type { DisputeReason, EvidenceFields } from "./disputes/types";
import { generateLetter, type LetterInput, type LetterResult } from "./letter-tool";
import { articleData, breadcrumbData, definedTermSetData, faqPageData, jsonLd } from "./seo";

export type EvidenceField = keyof EvidenceFields;

/** What each evidence field is called on the page, with Shopify's API name next to it. */
export const FIELD_NAMES: Record<EvidenceField, string> = {
  ...FIELD_LABELS,
  shippingAddress: "Shipping address",
};

export interface Guide {
  slug: string;
  /**
   * "reason": one chargeback reason code (or a few). "process": inquiries, deadlines, prevention.
   * "money": fees, refunds, friendly fraud, losing, and the glossary.
   */
  group: "reason" | "process" | "money";
  reasons: DisputeReason[];
  title: string; // <title> and <h1>
  short?: string; // card title on /guides when the title doesn't start with "How to answer"
  description: string; // meta description, at most ~160 characters
  claim: string; // what the customer's bank is saying (or, for process guides, the intro)
  evidence: Array<{ item: string; why: string }>; // in order of weight
  /** Which fields of Shopify's dispute evidence carry it, and what to put in each. */
  fields?: Array<{ fields: EvidenceField[]; what: string }>;
  accept: string; // when it isn't worth fighting
  mistakes: string[];
  related?: string[]; // slugs worth reading next
  /** Section headings for guides that aren't about one reason code. */
  headings?: { evidence?: string; accept?: string; mistakes?: string };
  /** Long-form body, shown after the intro and before the evidence list. */
  sections?: GuideSection[];
  /** The "start here" guide: featured first on /guides and the home page, and links to every reason guide. */
  pillar?: boolean;
  /** YYYY-MM-DD. Defaults to GUIDES_PUBLISHED. */
  published?: string;
  /** YYYY-MM-DD, when the words last changed. Defaults to GUIDES_UPDATED. */
  updated?: string;
  /** Order details for the example response letter on reason guides, over EXAMPLE_ORDER. */
  example?: Partial<LetterInput>;
  /** Short questions and answers shown near the end, also published as FAQPage JSON-LD. */
  faq?: GuideFaq[];
  /** Terms for the glossary page, shown as a definition list and published as DefinedTermSet JSON-LD. */
  glossary?: GlossaryTerm[];
  /** A Shopify reason or guide slug for the demo link (demoLinkFor). Defaults to the guide's slug. */
  demoReason?: string;
  /** The closing "StorePilot builds this for you" line, in place of the default. */
  closing?: string;
}

export interface GuideLink {
  /** A site path: "/guides/fraudulent", "/reason-codes/visa-10-4", "/guides/chargeback-glossary#arn". */
  href: string;
  label: string;
}

export interface GuideFaq {
  q: string;
  a: string;
}

export interface GlossaryTerm {
  /** Anchor id, URL-safe. */
  id: string;
  term: string;
  /** One to three sentences. */
  definition: string;
  links?: GuideLink[];
}

export interface GuideSection {
  /** Anchor id, URL-safe. */
  id: string;
  heading: string;
  paragraphs?: string[];
  /** Numbered steps. */
  steps?: string[];
  bullets?: string[];
  /** "Read more" links shown under the section. */
  links?: GuideLink[];
}

/** When the first guides went up, and when every guide last changed. */
export const GUIDES_PUBLISHED = "2026-11-26";
export const GUIDES_UPDATED = "2026-12-10";

export const GUIDE_GROUPS: Array<{ id: Guide["group"]; title: string; intro: string }> = [
  {
    id: "reason",
    title: "Chargebacks by reason",
    intro: "Your dispute email and the dispute page in Shopify name a reason. Each one needs different evidence.",
  },
  {
    id: "process",
    title: "Inquiries, deadlines and prevention",
    intro: "What to do before a chargeback, how long you have, what happens after you submit, and how to get fewer of them.",
  },
  {
    id: "money",
    title: "Fees, refunds, fraud and outcomes",
    intro: "What a chargeback costs, when a refund is the better move, how to handle friendly fraud, what happens if you lose, and the words banks use.",
  },
];

export const GUIDES: Guide[] = [
  {
    slug: "shopify-chargeback-what-to-do",
    group: "process",
    pillar: true,
    reasons: [],
    published: "2026-12-10",
    title: "Got a chargeback email from Shopify? What to do now",
    short: "Got a chargeback email from Shopify? Start here",
    description:
      "Shopify emailed you about a chargeback. Where the money went, the fee, your deadline, whether to fight, and how to respond in your Shopify admin.",
    claim:
      "A customer asked their bank to reverse a payment, the bank opened a dispute, and Shopify Payments emailed you. Nothing is decided yet. You have a deadline to answer, and what you send decides whether you get the money back. Here is what happened, what it costs, and what to do, in order.",
    sections: [
      {
        id: "what-happened",
        heading: "What the email means",
        paragraphs: [
          "The cardholder contacted their bank about a charge from your store. The bank opened a dispute and Shopify passed it on to you. The email, and the dispute in your Shopify admin, show the order, the amount, the reason the bank gave, and the date your response is due.",
          "The reason matters most. “Fraudulent”, “product not received”, “duplicate” and the others each need different evidence, so find yours before you gather anything. There is a guide for every reason at the bottom of this page.",
        ],
      },
      {
        id: "money",
        heading: "Where the money went",
        paragraphs: [
          "For a chargeback, Shopify takes the disputed amount out of your Shopify Payments balance as soon as the dispute opens, along with a chargeback fee. You don't have to do anything for that to happen.",
          "Don't refund the order now. The customer already has the money back through their bank, so a refund would pay them twice. If you win the dispute, the disputed amount goes back into your balance.",
        ],
      },
      {
        id: "fee",
        heading: "The chargeback fee",
        paragraphs: [
          "Shopify charges a fee for each chargeback. The amount depends on your country and is listed in Shopify's help center. Whether the fee comes back when you win also depends on your country.",
          "For most stores the fee is a cost of the chargeback whether you answer or not, so it shouldn't decide whether you fight. The disputed amount and your evidence should.",
        ],
      },
      {
        id: "deadline",
        heading: "Your deadline",
        paragraphs: [
          "The dispute in your Shopify admin shows the date your evidence is due. It's usually 7 to 21 days after the dispute opens. It comes from the cardholder's bank and card network, so Shopify can't extend it.",
          "If you add nothing by then, Shopify sends only the order details it already has, and that rarely answers the bank's claim. Start today: tracking details and old customer emails take longer to find than you expect.",
        ],
      },
      {
        id: "inquiry-or-chargeback",
        heading: "Inquiry or chargeback?",
        paragraphs: [
          "Shopify's email and the dispute page say which one you have.",
        ],
        bullets: [
          "An inquiry is the bank asking questions before deciding on a chargeback. No money has been taken yet. Answering costs nothing and can stop it from becoming a chargeback. If the order really was a mistake, refunding now usually closes it.",
          "A chargeback means the money has already been taken back. The only way to get it back is to win the dispute.",
        ],
      },
      {
        id: "fight-or-accept",
        heading: "Should you fight it?",
        paragraphs: [
          "Ask two questions. Can you show what the bank needs for this reason? And is the amount worth the time it takes? StorePilot answers them the same way for every dispute:",
        ],
        bullets: [
          "It scores your evidence out of 100 against the checklist for the dispute's reason. Delivery proof counts most for “not received”; the address and security code checks count most for “fraudulent”.",
          "65 or more: fight. Under 35: accept, because banks rarely side with you without that evidence. In between, it's your call, and worth fighting if you can add something StorePilot can't see, such as emails with the customer.",
          "Small amounts: under your minimum (20 in your store's currency unless you change it), it only recommends fighting when the evidence scores 80 or more. A weak case for a small amount isn't worth your afternoon.",
          "If you already refunded the order in full, always fight: otherwise the customer is paid twice.",
          "If the order was never shipped and the reason is “product not received”, accept, and ship or refund instead.",
          "An inquiry is always worth answering, because answering is free.",
        ],
      },
      {
        id: "respond",
        heading: "How to respond in your Shopify admin, step by step",
        steps: [
          "Open the dispute. Use the link in Shopify's email, or open the order in your Shopify admin: a disputed order shows the chargeback or inquiry at the top of the order page.",
          "Read the reason and the due date. Open the guide for that reason below to see what evidence it needs, most important first.",
          "Gather the evidence. The payment's address (AVS) and security code (CVV) results are in the order's payment details. Tracking and delivery dates are on the fulfillment. Emails and chats with the customer, and your refund and shipping policies, come from wherever you keep them.",
          "Start the response from the dispute. Shopify shows a form with fields for the customer's details, the shipping address, your refund and cancellation policies, and a written explanation, plus places to upload files such as screenshots.",
          "Write the explanation as a short letter: the order, the bank's claim, and the facts that answer it, strongest first. Our free letter tool writes one from a few details.",
          "Upload the files that back up the letter: the carrier's tracking page showing delivery, emails with the customer, the product page.",
          "Check every field, then submit. You can save a draft and come back, but once you submit you can't change or add to the response.",
        ],
      },
      {
        id: "after",
        heading: "What happens after you submit",
        paragraphs: [
          "Shopify sends your response to the cardholder's bank and the dispute shows as under review. There's nothing more to send. Decisions often take weeks and can take a couple of months.",
          "If you win, the disputed amount goes back into your Shopify balance. If you lose, the cardholder keeps it. Either way, Shopify emails you and the dispute shows the outcome.",
        ],
      },
    ],
    headings: {
      evidence: "Your checklist for today",
      accept: "If you decide not to fight",
      mistakes: "Mistakes that lose disputes",
    },
    evidence: [
      { item: "Check whether it's an inquiry or a chargeback", why: "An inquiry has no money taken yet and is always worth answering." },
      { item: "Write down the due date", why: "It's on the dispute in your Shopify admin. Plan to submit a few days before it." },
      { item: "Don't refund the order", why: "The money has already gone back to the customer through their bank." },
      { item: "Find the reason and open its guide", why: "Each reason needs different evidence. The guides are listed below." },
      { item: "Gather the evidence and decide", why: "Fight if you can show what the reason needs and the amount is worth it. Otherwise accept." },
      { item: "Submit once, before the deadline", why: "Check every field first: there's no second chance to add something." },
    ],
    accept:
      "If you can't show what the reason needs, or the amount is smaller than the time it would take, let it go: accept the chargeback from the dispute in Shopify, or leave it. If you add no evidence, Shopify sends only the order details it already has on the due date, or accepts the chargeback for you on disputes it marks “Not enough evidence to challenge this chargeback”. Either way, expect the same result as answering and losing. Don't refund the order instead. Then look at what caused it, so the next one doesn't happen.",
    mistakes: [
      "Refunding the order after the chargeback opened. The customer gets paid twice.",
      "Waiting until the last day, then finding the tracking number or emails are hard to get.",
      "Sending everything you have instead of what the reason asks for. A short letter that answers the claim reads better than twenty attachments.",
      "Submitting before the evidence is complete. You can't add to a response after it's sent.",
      "Trusting the customer to withdraw the dispute after you talk to them. Even if they say they will, submit your evidence before the deadline.",
    ],
    related: ["deadlines", "inquiry", "prevent-chargebacks"],
  },
  {
    slug: "product-not-received",
    example: {},
    group: "reason",
    reasons: ["PRODUCT_NOT_RECEIVED"],
    title: "How to answer a “product not received” chargeback on Shopify",
    description:
      "The customer says the order never arrived. What evidence wins a Shopify Payments “not received” dispute, and when to accept it instead.",
    claim:
      "The cardholder told their bank the order never arrived. The bank wants to see that you shipped it to the address they gave and that it was delivered.",
    evidence: [
      { item: "Carrier proof of delivery", why: "The single strongest piece. A delivered scan with a date on the tracking page usually decides the case." },
      { item: "Tracking number and carrier", why: "Lets the bank check the delivery themselves. Include the tracking link, not only the number." },
      { item: "Shipping address matches the billing address", why: "Shows the parcel went where the cardholder lives, not to a forwarding address." },
      { item: "The customer's order history", why: "Earlier orders that arrived without complaint make a sudden “never arrived” less believable." },
      { item: "Your shipping policy", why: "Especially the part about who is responsible once the carrier marks a parcel delivered." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. Ship date, carrier, tracking number and delivery date first, then the line in your shipping policy about parcels marked delivered." },
      { fields: ["shippingAddress"], what: "The address the order went to, so the bank can compare it with the delivery scan and the billing address." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order, as it appears on the order." },
    ],
    accept:
      "If the parcel was shipped without tracking, or tracking stops before delivery, you have little to show. For small orders, accepting and reshipping or refunding is usually cheaper than a long dispute.",
    mistakes: [
      "Sending tracking for a different order, or only the number without the carrier.",
      "Writing a long story instead of pointing at the delivery scan.",
      "Missing the deadline: after it you can't add evidence, and Shopify sends only the order details it already has, which rarely wins.",
    ],
    related: ["product-unacceptable", "deadlines", "prevent-chargebacks"],
  },
  {
    slug: "fraudulent",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US", statementName: "FERNANDFIELD" },
    group: "reason",
    reasons: ["FRAUDULENT"],
    title: "How to answer a “fraudulent” chargeback on Shopify",
    description:
      "The cardholder says they didn't make the purchase. Which payment checks and order details win a Shopify Payments fraud dispute.",
    claim:
      "The cardholder says they didn't authorize the payment. The bank wants signs that the real cardholder placed the order.",
    evidence: [
      { item: "Address verification (AVS) result", why: "A full match means whoever paid knew the cardholder's billing street and postal code." },
      { item: "Security code (CVV) result", why: "A match shows the person had the physical card or its full details." },
      { item: "Proof of delivery", why: "Delivered to the billing address is strong; delivered to an unrelated address weakens the case." },
      { item: "Customer history", why: "Earlier undisputed orders from the same customer and card suggest a forgotten purchase, not fraud." },
      { item: "IP address and device", why: "An IP in the cardholder's region supports that they placed the order." },
      { item: "Shipping address matches billing", why: "Fraudsters usually ship elsewhere. A match is a good sign for you." },
    ],
    fields: [
      { fields: ["accessActivityLog"], what: "The purchase IP address, the AVS and CVV results, the card brand and last four digits, and how many orders the customer account has placed. StorePilot writes this from the order's payment details." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order. A name and email that match the cardholder help." },
      { fields: ["shippingAddress"], what: "Where the order went, so the bank can compare it with the billing address." },
      { fields: ["uncategorizedText"], what: "The letter. The checks that passed, then earlier undisputed orders, then delivery." },
    ],
    accept:
      "If AVS and CVV failed or were unavailable, the order shipped to a different address, and the customer is new, the order was probably fraud. Accept it, and look at your fraud settings so the next one is caught earlier.",
    mistakes: [
      "Arguing that Shopify's fraud analysis said “low risk”. Banks want the underlying checks, not a score.",
      "Leaving out the customer's past orders when they exist.",
      "Refunding after the chargeback opened. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["unrecognized-charge", "debit-not-authorized", "prevent-chargebacks"],
  },
  {
    slug: "unrecognized-charge",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US", statementName: "FERNANDFIELD" },
    group: "reason",
    reasons: ["UNRECOGNIZED"],
    title: "How to answer an “unrecognized charge” chargeback on Shopify",
    description:
      "The cardholder doesn't recognize the charge on their statement. How to show what they bought and that their card was used, and when it's really fraud.",
    claim:
      "The cardholder told their bank they don't recognize the charge. Often they do know the purchase but not the name on their statement, or someone in their household placed the order. The bank wants to see what was bought, by whom, and that the cardholder's own details were used.",
    evidence: [
      { item: "What was bought, and the name on their statement", why: "Order number, date, items and amount, plus the name the charge appears under. If that name differs from your store's, explain the link. Once the cardholder connects the name to the order, there is little left to dispute." },
      { item: "Address verification (AVS) result", why: "A full match means whoever paid knew the cardholder's billing street and postal code." },
      { item: "Security code (CVV) result", why: "A match shows the person had the card or its full details." },
      { item: "Proof of delivery", why: "Delivered to the cardholder's billing address is strong evidence the purchase was theirs." },
      { item: "Customer history", why: "Earlier orders on the same customer account that weren't disputed point to a forgotten purchase, not a stranger." },
      { item: "Customer name and email", why: "An email address that belongs to the cardholder links the order to them." },
      { item: "IP address", why: "An IP in the cardholder's region supports that they placed the order." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. Start with the order in plain terms and the name on the statement, then the payment checks that passed, earlier orders and the delivery." },
      { fields: ["accessActivityLog"], what: "The purchase IP address, the AVS and CVV results, the card brand and last four digits, and the customer account's order count. StorePilot writes this from the order's payment details." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order, so the bank can match it to the cardholder." },
      { fields: ["shippingAddress"], what: "Where the order went, so the bank can compare it with the billing address." },
    ],
    accept:
      "If AVS and CVV failed or weren't checked, the order went to an address that has nothing to do with the cardholder, and the customer is new, it was probably fraud rather than a forgotten purchase. Accept it, and look at your fraud settings.",
    mistakes: [
      "Arguing only that the payment was authorized. Say plainly what was bought and under what name it appears on the statement first.",
      "Relying on the customer to withdraw the dispute after you contact them. Even if they say they will, submit your evidence before the deadline.",
      "Refunding after the chargeback opened. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["fraudulent", "inquiry", "prevent-chargebacks"],
  },
  {
    slug: "debit-not-authorized",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US" },
    group: "reason",
    reasons: ["DEBIT_NOT_AUTHORIZED"],
    title: "How to answer a “debit not authorized” chargeback on Shopify",
    description:
      "The bank says the account holder didn't authorize the payment. What shows the real customer paid, and when to accept a Shopify Payments debit dispute.",
    claim:
      "The customer's bank says money was taken from the account without the account holder's permission. It's rarer than a “fraudulent” claim, but the question is the same: did the account holder place this order? The bank wants to see that they did.",
    evidence: [
      { item: "Address verification (AVS) result", why: "A full match means whoever paid knew the account holder's billing street and postal code." },
      { item: "Security code (CVV) result", why: "A match shows the person had the card or its full details." },
      { item: "Proof of delivery", why: "Delivered to the account holder's billing address ties the order to them." },
      { item: "Customer history", why: "Earlier orders from the same customer that were paid and never disputed make an unauthorized payment unlikely." },
      { item: "Customer name and email", why: "A name that matches the account holder, and an email address they've used with you before, link the order to them." },
      { item: "IP address", why: "An IP in the account holder's region supports that they placed the order." },
    ],
    fields: [
      { fields: ["accessActivityLog"], what: "The purchase IP address, the AVS and CVV results, the card brand and last four digits, and the customer account's order count. StorePilot writes this from the order's payment details." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order, so the bank can compare it with the account holder." },
      { fields: ["shippingAddress"], what: "Where the order went, so the bank can compare it with the billing address." },
      { fields: ["uncategorizedText"], what: "The letter. State that the account holder placed the order, then the checks that passed, earlier orders and the delivery." },
    ],
    accept:
      "If the payment checks didn't pass, the name and address on the order have nothing to do with the account holder, and the customer is new, there is nothing that ties them to the order. Accept it, and look at your fraud settings: the same signs usually mean fraud.",
    mistakes: [
      "Treating it as a bank error. This reason says the account holder didn't give permission, so answer it the way you would a fraud claim.",
      "Sending Shopify's fraud analysis result instead of the checks underneath it.",
      "Refunding after the chargeback opened. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["fraudulent", "unrecognized-charge", "incorrect-account-details"],
  },
  {
    slug: "product-unacceptable",
    example: {
      productDescription: "Waxed cotton canvas tote, 16 x 14 inches, olive green, with leather handles, as shown in the product photos.",
      refundPolicy: "Returns accepted within 30 days of delivery for unused items in their original packaging.",
      returnStatus: "offered",
      contactNotes:
        "On October 12 the customer emailed to say the colour looked darker than the photos. We offered a free return for a full refund the same day and sent a prepaid label. The bag was not sent back.",
    },
    group: "reason",
    reasons: ["PRODUCT_UNACCEPTABLE"],
    title: "How to answer a “not as described” chargeback on Shopify",
    description:
      "The customer says the item was defective or not as described. What evidence wins a Shopify Payments “product unacceptable” dispute.",
    claim:
      "The cardholder says what they received was damaged, defective, or different from the listing. The bank wants to know what you promised and whether you offered a fair fix.",
    evidence: [
      { item: "Your refund and return policy", why: "Shows the customer had a way to return the item and didn't use it." },
      { item: "The product description and photos", why: "Lets the bank compare what was listed with what the customer says arrived." },
      { item: "Proof of delivery", why: "Confirms which item arrived and when, which matters for return windows." },
      { item: "Customer history and messages", why: "Any conversation where you offered a return, exchange or partial refund helps a lot." },
      { item: "Tracking", why: "Supports the delivery date for your return-window argument." },
    ],
    fields: [
      { fields: ["refundPolicyDisclosure"], what: "Your refund policy as it was shown at checkout. Quote the part about returns and defects." },
      { fields: ["refundRefusalExplanation"], what: "Why no refund was given: the customer never asked for a return, or asked after the window closed, or didn't send the item back." },
      { fields: ["uncategorizedText"], what: "The letter. What the listing said, what was delivered and when, and any return or exchange you offered." },
      { fields: ["shippingAddress"], what: "Where the order was delivered." },
    ],
    accept:
      "If the customer contacted you first and you didn't respond, or the product really was not as described, accept and refund. Banks side with customers who tried to resolve it with you.",
    mistakes: [
      "Not explaining why a refund was refused (for example, the return window had passed).",
      "Quoting a refund policy that wasn't visible at checkout.",
    ],
    related: ["credit-not-processed", "product-not-received"],
  },
  {
    slug: "credit-not-processed",
    example: { refundPolicy: "Returns accepted within 30 days of delivery for unused items in their original packaging.", returnStatus: "returned_refunded", refundAmount: "86.00", refundDate: "2026-10-20" },
    group: "reason",
    reasons: ["CREDIT_NOT_PROCESSED"],
    title: "How to answer a “credit not processed” chargeback on Shopify",
    description:
      "The customer says they were promised a refund that never came. How to answer a Shopify Payments “credit not processed” dispute.",
    claim:
      "The cardholder says they returned the item or were promised a refund that they never received.",
    evidence: [
      { item: "The refund record", why: "If you already refunded, the date and amount usually win the dispute outright." },
      { item: "Your refund policy", why: "If no refund was due, the policy explains why (return window, condition, final sale)." },
      { item: "Proof of delivery", why: "Supports when the return window started." },
    ],
    fields: [
      { fields: ["refundRefusalExplanation"], what: "Either the refund you already issued, with amount and date, or the reason none was due." },
      { fields: ["refundPolicyDisclosure"], what: "Your refund policy as shown at checkout, trimmed to the clause that applies." },
      { fields: ["uncategorizedText"], what: "The letter. The refund record first if there is one; otherwise the policy clause and the dates that put the order outside it." },
    ],
    accept:
      "If the customer returned the item and you haven't refunded yet, accept the dispute rather than refunding as well: refunding and losing the dispute means paying twice.",
    mistakes: [
      "Issuing a refund after the dispute opened and not saying so in the response.",
      "Not stating which part of the policy made the order non-refundable.",
    ],
    related: ["product-unacceptable", "duplicate-charge", "deadlines"],
  },
  {
    slug: "subscription-cancelled",
    example: {
      items: "Monthly coffee subscription, 1 bag (October renewal)",
      amount: "24.00",
      orderDate: "2026-10-01",
      shippedDate: "2026-10-02",
      deliveryDate: "2026-10-05",
      subscriptionTerms: "Renews on the 1st of each month. Cancel any time before the renewal date from your account page or by emailing us.",
      refundPolicy: "Renewal orders can't be refunded once they have shipped.",
      renewalDate: "2026-10-01",
      cancelStatus: "after_charge",
      cancelDate: "2026-10-04",
    },
    group: "reason",
    reasons: ["SUBSCRIPTION_CANCELLED"],
    title: "How to answer a “subscription cancelled” chargeback on Shopify",
    description:
      "The customer says they cancelled but were still charged. How to answer a Shopify Payments subscription dispute.",
    claim:
      "The cardholder says they cancelled a subscription and were charged anyway.",
    evidence: [
      { item: "Your subscription terms and cancellation policy", why: "Shows how and when cancellations take effect, and that the customer agreed to it." },
      { item: "Your refund policy", why: "Covers whether charges already processed can be refunded." },
      { item: "Customer history", why: "Shows the earlier charges the customer did not dispute." },
      { item: "Proof of delivery for this period", why: "Shows the customer received what this charge paid for." },
    ],
    fields: [
      { fields: ["cancellationPolicyDisclosure"], what: "Your cancellation terms as the customer agreed to them. StorePilot uses the terms of service from your Shopify policies." },
      { fields: ["cancellationRebuttal"], what: "Why the charge stands: no cancellation request before the renewal date, or the request came after this billing date." },
      { fields: ["refundPolicyDisclosure"], what: "Whether charges that already went through can be refunded." },
      { fields: ["uncategorizedText"], what: "The letter. The renewal date, the cancellation terms, and the delivery for this period." },
    ],
    accept:
      "If the customer cancelled before the renewal date and you have no record showing otherwise, accept it and check your cancellation flow.",
    mistakes: [
      "Not explaining when the cancellation would have taken effect.",
      "Leaving out that the shipment for the disputed period was delivered.",
    ],
    related: ["credit-not-processed", "unrecognized-charge"],
  },
  {
    slug: "duplicate-charge",
    example: {
      otherOrderNumber: "1043",
      otherOrderDate: "2026-10-02",
      orderDifferences: "Order #1043 was a separate purchase of 1 x Canvas zip pouch (sand), placed two hours later and shipped in its own parcel.",
    },
    group: "reason",
    reasons: ["DUPLICATE"],
    title: "How to answer a “duplicate charge” chargeback on Shopify",
    description:
      "The customer says they were charged twice. How to show the charges were for separate orders in a Shopify Payments dispute.",
    claim: "The cardholder says the same purchase was charged more than once.",
    evidence: [
      { item: "Both orders, side by side", why: "Different items, dates or amounts show the charges were for separate purchases." },
      { item: "Proof of delivery for each", why: "Two deliveries for two orders is hard to argue with." },
      { item: "Any refund of the duplicate", why: "If one charge was already refunded, the dispute should be closed in your favour." },
      { item: "Customer history", why: "Shows a pattern of separate purchases." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. Each charge, the order it belongs to, its date, amount and items, and the delivery for each." },
      { fields: ["refundRefusalExplanation"], what: "If you already refunded one of the charges, the amount and date. StorePilot doesn't fill this one for duplicate disputes; add it under “Show every evidence field”." },
      { fields: ["shippingAddress"], what: "Where the disputed order was delivered." },
    ],
    accept: "If it really was charged twice and you haven't refunded, accept the dispute rather than refunding as well.",
    mistakes: ["Not explaining which order each charge belongs to."],
    related: ["credit-not-processed", "bank-cannot-process"],
  },
  {
    slug: "general-dispute",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US", productDescription: "Waxed cotton canvas tote, 16 x 14 inches, olive green, with leather handles, as shown in the product photos.", refundPolicy: "Returns accepted within 30 days of delivery for unused items in their original packaging.", returnStatus: "no_contact" },
    group: "reason",
    reasons: ["GENERAL"],
    title: "How to answer a “general” chargeback on Shopify",
    description:
      "The dispute reason is “general”, so the claim is vague. What to send so the bank sees a complete, legitimate order.",
    claim:
      "The bank didn't say exactly what the cardholder is unhappy about. Without a specific claim to rebut, the job is to show the whole order was legitimate, delivered and handled fairly.",
    evidence: [
      { item: "Proof of delivery", why: "The most general proof that the customer got what they paid for." },
      { item: "AVS and CVV results", why: "Shows the real cardholder placed the order." },
      { item: "Customer history", why: "Earlier undisputed orders support a legitimate customer relationship." },
      { item: "Your refund policy", why: "Shows the customer had a way to resolve a problem with you directly." },
      { item: "The product description", why: "Lets the bank see what was sold, in case the real complaint is about the product." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. A short account of the whole order: what was bought, that the payment checks passed, that it was delivered, and how the customer could have asked for a refund." },
      { fields: ["accessActivityLog"], what: "The purchase IP address and the AVS and CVV results, which show the cardholder placed the order." },
      { fields: ["refundPolicyDisclosure"], what: "Your refund policy as shown at checkout." },
      { fields: ["shippingAddress"], what: "Where the order was delivered." },
    ],
    accept:
      "If you can't find any message from the customer and the order has no tracking, a vague dispute is hard to win. On small amounts, accepting is often the better use of your time.",
    mistakes: [
      "Guessing at the customer's complaint and arguing only that point.",
      "Not checking your inbox: the customer may have written to you first, and that message often explains the dispute.",
    ],
    related: ["customer-initiated", "fraudulent", "product-unacceptable"],
  },
  {
    slug: "customer-initiated",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US", productDescription: "Waxed cotton canvas tote, 16 x 14 inches, olive green, with leather handles, as shown in the product photos.", refundPolicy: "Returns accepted within 30 days of delivery for unused items in their original packaging.", returnStatus: "no_contact" },
    group: "reason",
    reasons: ["CUSTOMER_INITIATED"],
    title: "How to answer a “customer initiated” chargeback on Shopify",
    description:
      "The customer disputed the charge without a specific reason. How to find out what went wrong, and what evidence covers a vague Shopify Payments dispute.",
    claim:
      "The cardholder disputed the charge with their bank, and the bank didn't file it under a specific reason. Shopify's advice for this reason is to contact the customer and ask why. Until you know, the job is to show the whole order was legitimate, delivered and handled fairly.",
    evidence: [
      { item: "What the customer told you", why: "Check your support inbox for messages from them. If they complained about delivery, quality or a refund, answer that complaint directly, using the guide for that reason. StorePilot can't see your email, so add this yourself." },
      { item: "Proof of delivery", why: "The most general proof that the customer got what they paid for." },
      { item: "AVS and CVV results", why: "Shows the real cardholder placed the order." },
      { item: "Customer history", why: "Earlier undisputed orders support a legitimate customer relationship." },
      { item: "Your refund policy", why: "Shows the customer had a way to sort out a problem with you before going to their bank." },
      { item: "What was sold", why: "Items, variants and SKUs, in case the real complaint is about the product." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. If you know the complaint, answer it first. Otherwise a short account of the whole order: what was bought, that the payment checks passed, the delivery, and how the customer could have asked for a refund." },
      { fields: ["accessActivityLog"], what: "The purchase IP address and the AVS and CVV results. StorePilot's template draft only fills this for fraud-type reasons; if it's empty, add it under “Show every evidence field”." },
      { fields: ["refundPolicyDisclosure"], what: "Your refund policy as shown at checkout. Same as above: add it under “Show every evidence field” if the draft left it empty." },
      { fields: ["shippingAddress"], what: "Where the order was delivered." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order." },
    ],
    accept:
      "If the customer wrote to you before disputing and the complaint is fair, for example an order that never shipped or a refund you agreed to and didn't send, accept it. The same goes for an order with no tracking where you can't find out what went wrong: on small amounts, accepting is often the better use of your time.",
    mistakes: [
      "Not contacting the customer. A short, polite email asking what went wrong often explains the dispute, and they may ask their bank to withdraw it. Submit your evidence anyway.",
      "Guessing at the complaint and arguing only that point. Without a message from the customer, cover the whole order.",
      "Refunding after the chargeback opened. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["general-dispute", "product-not-received", "product-unacceptable"],
  },
  {
    slug: "bank-cannot-process",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US" },
    group: "reason",
    reasons: ["BANK_CANNOT_PROCESS"],
    title: "How to answer a “bank cannot process” chargeback on Shopify",
    description:
      "The customer's bank says it couldn't process the charge. What you can actually show, and when accepting a Shopify Payments dispute is the better call.",
    claim:
      "The customer's bank says it couldn't process the charge. This reason is rare for card payments and points to a problem on the bank's side, not with your goods. You can't fix the bank's problem, but you can show the payment went through normally at checkout and that the customer got what they paid for.",
    evidence: [
      { item: "The payment record", why: "Card brand, last four digits, amount and date. An order Shopify shows as paid means the card issuer approved the charge when the customer checked out." },
      { item: "Refunds and other charges for the order", why: "Check whether the order was already refunded, or charged twice. A refund with its date and amount usually settles the dispute; a second charge is a different problem to fix." },
      { item: "AVS and CVV results", why: "Show the cardholder's details were checked and accepted when they paid." },
      { item: "Proof of delivery", why: "Shows the customer received what the charge paid for." },
      { item: "Customer history", why: "Earlier orders that were paid without trouble suggest this one should have been too." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. The order and amount, that the payment was approved at checkout, any refund, and the delivery. Keep it to the payment; the bank hasn't complained about the product." },
      { fields: ["accessActivityLog"], what: "The AVS and CVV results and the card's last four digits. StorePilot's template draft doesn't fill this for this reason; add it under “Show every evidence field”." },
      { fields: ["refundRefusalExplanation"], what: "Only if you already refunded the order: the amount and date." },
      { fields: ["shippingAddress"], what: "Where the order was delivered." },
    ],
    accept:
      "If the amount is small and the bank gives no detail, accepting often costs less than your time. The customer still has the order, so after accepting, contact them and ask them to pay another way, for example with an invoice from a draft order in Shopify.",
    mistakes: [
      "Missing an earlier refund or a second charge on the same order. Look at the order before you write anything.",
      "Charging the customer again without asking them first.",
      "Refunding while the dispute is open. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["incorrect-account-details", "insufficient-funds", "duplicate-charge"],
  },
  {
    slug: "incorrect-account-details",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US" },
    group: "reason",
    reasons: ["INCORRECT_ACCOUNT_DETAILS"],
    title: "How to answer an “incorrect account details” chargeback on Shopify",
    description:
      "The customer's bank says the account details used to pay were wrong. What a merchant can show, and when to accept a Shopify Payments dispute.",
    claim:
      "The customer's bank says the account details used for the payment were wrong, for example an account that doesn't belong to the customer. Like the other bank-side reasons it's rare for card payments and isn't about your goods. What you can show is that the payment was approved at checkout with the details the customer entered, and who the order belongs to.",
    evidence: [
      { item: "The payment record", why: "Card brand, last four digits, amount and date, and that the issuer approved the charge at checkout." },
      { item: "Customer name, email and billing address", why: "The details the customer gave at checkout. If they match the account holder, the bank can see the order was theirs." },
      { item: "AVS and CVV results", why: "A match shows the details entered belonged to the card that was charged." },
      { item: "Proof of delivery", why: "Delivered to the billing address ties the order to the account holder." },
      { item: "Customer history", why: "Earlier orders from this customer that were paid without trouble." },
    ],
    fields: [
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order, so the bank can compare it with the account holder." },
      { fields: ["accessActivityLog"], what: "The AVS and CVV results, the card brand and last four digits, and the purchase IP address. StorePilot's template draft doesn't fill this for this reason; add it under “Show every evidence field”." },
      { fields: ["shippingAddress"], what: "Where the order went, so the bank can compare it with the billing address." },
      { fields: ["uncategorizedText"], what: "The letter. The order and amount, the details the customer entered, that the payment was approved at checkout, and the delivery." },
    ],
    accept:
      "If the name and billing address on the order have nothing to do with the account holder, the details were probably someone else's and the order may be fraud: accept it, and look at your fraud settings. On small amounts, accepting and asking the customer to pay another way, for example with an invoice from a draft order in Shopify, is usually quicker than a dispute.",
    mistakes: [
      "Putting full card or account numbers in the response. The last four digits are enough.",
      "Accusing the customer. A mistyped detail or a closed account is possible, and a polite email asking them to pay another way may sort it out faster.",
      "Refunding while the dispute is open. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["bank-cannot-process", "debit-not-authorized", "insufficient-funds"],
  },
  {
    slug: "insufficient-funds",
    published: "2026-12-03",
    example: { avs: "match", cvv: "match", ipLocation: "Springfield, Illinois, US" },
    group: "reason",
    reasons: ["INSUFFICIENT_FUNDS"],
    title: "How to answer an “insufficient funds” chargeback on Shopify",
    description:
      "The customer's bank says the account didn't have enough money. What you can show, and why accepting is often the better call on small amounts.",
    claim:
      "The customer's bank says the account didn't have enough money to cover the payment. For a card payment the issuer approved at checkout this is unusual, and it says nothing about your goods. The useful things to show are that the payment was approved when the customer ordered and that they received what they paid for.",
    evidence: [
      { item: "The payment record", why: "Amount, date, card brand and last four digits. An order Shopify shows as paid means the issuer approved the charge at checkout." },
      { item: "Proof of delivery", why: "Shows the customer has the goods the payment was for." },
      { item: "Refunds and other charges for the order", why: "Check whether the order was already refunded or charged twice before you answer." },
      { item: "Customer name, email and address", why: "Who placed the order, so the bank can match it to the account holder." },
      { item: "AVS and CVV results", why: "Show the account holder's details were used and accepted at checkout." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "The letter. The order and amount, that the payment was approved at checkout, and the delivery. Mention any refund." },
      { fields: ["accessActivityLog"], what: "The AVS and CVV results and the card's last four digits. StorePilot's template draft doesn't fill this for this reason; add it under “Show every evidence field”." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order." },
      { fields: ["shippingAddress"], what: "Where the order was delivered." },
    ],
    accept:
      "On small amounts, accepting is usually cheaper than your time. The customer still owes you for the order, so contact them and ask them to pay another way, for example with an invoice from a draft order in Shopify. On larger amounts, answering with the payment record and the delivery takes a few minutes and is worth doing.",
    mistakes: [
      "Retrying the charge or charging the customer another way without asking them first.",
      "Arguing about the product or the customer's honesty. The bank's claim is about the account balance; keep the letter to the payment and the delivery.",
      "Refunding while the dispute is open. The money has already been taken back, so a refund pays it twice.",
    ],
    related: ["bank-cannot-process", "incorrect-account-details", "deadlines"],
  },
  {
    slug: "inquiry",
    group: "process",
    short: "Inquiries: before it becomes a chargeback",
    reasons: [],
    title: "How to answer a Shopify Payments inquiry before it becomes a chargeback",
    description:
      "An inquiry is the bank asking questions before a chargeback. No money has moved yet. What to send so it closes in your favour.",
    claim:
      "The cardholder's bank is asking about a charge before deciding whether to file a chargeback. The money hasn't been taken back yet, so a clear answer now can stop the dispute entirely.",
    evidence: [
      { item: "What was bought and when", why: "The order, the items and the date, so the cardholder recognizes the purchase." },
      { item: "The name on their statement", why: "Many inquiries are customers who don't recognize the store name on their bank statement." },
      { item: "Proof of delivery", why: "Shows the order arrived, which answers most questions on its own." },
      { item: "AVS and CVV results", why: "If fraud is suspected, shows the real cardholder's details were used." },
      { item: "How to reach you", why: "A support email and your refund policy show the customer can sort it out with you directly." },
    ],
    fields: [
      { fields: ["uncategorizedText"], what: "A short letter: what was bought, when, the store name on the statement, and that it was delivered." },
      { fields: ["customerFirstName", "customerLastName", "customerEmailAddress"], what: "Who placed the order, so the bank can match it to the cardholder." },
    ],
    accept:
      "If the order really was a mistake or never shipped, refund it now. That usually closes the inquiry without a chargeback fee.",
    mistakes: [
      "Ignoring it because no money has moved yet. An unanswered inquiry often becomes a chargeback.",
      "Answering after the deadline: inquiries have one too.",
    ],
    related: ["unrecognized-charge", "deadlines", "prevent-chargebacks"],
  },
  {
    slug: "deadlines",
    published: "2026-12-03",
    group: "process",
    reasons: [],
    title: "Shopify chargeback deadlines, and what happens after you submit",
    short: "Deadlines, and what happens after you submit",
    description:
      "How long you have to answer a Shopify Payments chargeback, what happens to the money, and what to expect after you submit your evidence.",
    claim:
      "Every Shopify Payments dispute has an evidence deadline, shown on the dispute in your Shopify admin. It's usually 7 to 21 days after the dispute opens, and it comes from the cardholder's bank and card network, so Shopify can't extend it. Here is what happens from the day it opens to the bank's decision.",
    headings: {
      evidence: "From dispute to decision, step by step",
      accept: "If you decide not to answer",
    },
    evidence: [
      { item: "The dispute opens", why: "For a chargeback, Shopify takes the disputed amount and a chargeback fee from your balance straight away. For an inquiry, no money moves yet, but it has a deadline too." },
      { item: "You gather the evidence", why: "What helps depends on the reason the bank gives, and each guide here lists it. Start early: tracking details and customer emails take time to find. StorePilot sorts disputes by deadline and emails you when one arrives and on its last day; paid plans also remind you 7 and 3 days before." },
      { item: "You submit, once", why: "Shopify sends your response to the bank, and after that you can't change it or add to it. Saving without submitting keeps a draft in Shopify, so check every field before you submit." },
      { item: "The bank reviews it", why: "The dispute shows as under review. Decisions often take weeks and can take a couple of months, depending on the bank and card network. There's nothing more to send in the meantime." },
      { item: "The decision", why: "If you win, the disputed amount goes back into your Shopify balance. If you lose, the cardholder keeps it. Whether the chargeback fee comes back when you win depends on your country, so check Shopify's help center for yours. StorePilot picks up the outcome from Shopify automatically." },
    ],
    accept:
      "If the evidence is thin or the amount is small, not answering is a fair choice. If you add no evidence, Shopify sends only the order details it already has on the due date, or accepts the chargeback for you on disputes it marks “Not enough evidence to challenge this chargeback”. That rarely wins, so expect the same result as answering and losing. Don't refund the order instead, because the money has already been taken back and a refund pays it twice. In StorePilot, “Accept the chargeback” records the decision so the dispute stops showing as needing a response.",
    mistakes: [
      "Waiting until the last day. After the deadline you can't add evidence, and Shopify sends only the order details it already has.",
      "Submitting before the evidence is complete. There's no second chance to add a delivery scan or a customer email.",
      "Refunding the order while the chargeback is open, which pays the customer twice.",
      "Trying to contact the cardholder's bank directly. Everything goes through the response you submit in Shopify.",
    ],
    related: ["inquiry", "prevent-chargebacks", "general-dispute"],
  },
  {
    slug: "prevent-chargebacks",
    published: "2026-12-03",
    group: "process",
    reasons: [],
    title: "How to prevent chargebacks on Shopify",
    short: "How to prevent chargebacks",
    description:
      "Practical ways to get fewer Shopify Payments chargebacks: a statement name customers recognize, tracking, visible policies, quick replies, and catching fraud.",
    claim:
      "Many chargebacks start with a customer who doesn't recognize a charge, can't see where their order is, or couldn't get an answer from you. Each of those has a fix you make once, and the same fixes give you better evidence when a dispute comes in anyway.",
    headings: {
      evidence: "What helps, most useful first",
      accept: "When a dispute comes in anyway",
    },
    evidence: [
      { item: "A statement name customers recognize", why: "Set the name that appears on card statements, in your Shopify Payments settings, to your store name or domain. It's the cheapest fix for “unrecognized” disputes." },
      { item: "Tracking on every shipment", why: "Tracked shipping with a delivery scan heads off “not received” claims, and wins them when they happen. For expensive orders, consider a signature on delivery." },
      { item: "Policies customers can find", why: "Publish refund, shipping and terms of service policies in Shopify's policy settings, and link them in your store's footer. Banks look for them when deciding, and StorePilot checks they're there." },
      { item: "A support email that gets answered", why: "Customers who can reach you ask you for a refund instead of asking their bank. Put your contact details on the order confirmation and reply within a day or two." },
      { item: "Refund before it becomes a chargeback", why: "If a complaint is fair, refund quickly. A refund before a chargeback opens costs you the order; a chargeback costs the order plus a fee." },
      { item: "A look at risky orders before you ship", why: "Check orders Shopify's fraud analysis flags, and orders where AVS or CVV failed or the shipping address is far from the billing address. Cancelling and refunding before shipping costs less than a fraud chargeback." },
      { item: "Clear subscription terms", why: "Say when renewals happen and how to cancel, and make cancelling easy. Customers who can't find the cancel button go to their bank." },
      { item: "Answer inquiries", why: "An inquiry is the bank asking before a chargeback. A clear answer often stops it there." },
    ],
    accept:
      "Some will still happen. Answer the ones you can win before the deadline, accept the ones you can't, and notice which reasons keep coming up: they tell you which of the fixes above matters most for your store.",
    mistakes: [
      "Shipping a risky order because the payment went through. An approved payment can still be fraud.",
      "Hiding the refund policy or making returns hard. Customers who can't get a refund from you ask their bank instead.",
      "Refunding after a chargeback has opened. Before it opens, a refund prevents it; after, it pays the customer twice.",
    ],
    related: ["unrecognized-charge", "fraudulent", "deadlines"],
  },
  // --- Batch 2 (2026-12-10): fees, timeline, refunds, friendly fraud, losing, evidence, glossary.
  // Shopify specifics follow help.shopify.com/en/manual/payments/chargebacks (chargeback-process,
  // resolve-chargeback, chargebacks-in-admin, network-dispute-resolution-programs), read 2026-12-10.
  {
    slug: "shopify-chargeback-fee",
    group: "money",
    reasons: [],
    published: "2026-12-10",
    title: "Shopify chargeback fee: what it costs and when you get it back",
    short: "The chargeback fee: what it costs, when it comes back",
    description:
      "What Shopify Payments charges per chargeback in your country, when it's taken, when you get it back, and why it shouldn't decide whether you fight.",
    claim:
      "Every Shopify Payments chargeback comes with a fee on top of the disputed amount. Here is what the fee is in your country, when Shopify takes it, when it comes back, and what a chargeback really costs your store.",
    sections: [
      {
        id: "amounts",
        heading: "How much the fee is, by country",
        paragraphs: [
          "Shopify sets one fee per chargeback, depending on the country your store is in. Shopify's help center lists these amounts:",
        ],
        bullets: [
          "United States: $15 USD.",
          "Canada: $15 CAD, or $15 USD.",
          "United Kingdom: £10 GBP.",
          "Australia: $25 AUD. New Zealand: $20 NZD.",
          "Most eurozone countries, including Germany, France, Spain, Italy and the Netherlands: €15 EUR. Ireland: €15 EUR plus 23% VAT.",
          "Switzerland, Sweden, Norway, Denmark and Poland: €15 EUR, or 15 CHF, 150 SEK, 200 NOK, 115 DKK or 75 PLN.",
          "Japan: ¥1,300 JPY. Hong Kong: $85 HKD. Singapore: $16.35 SGD. Mexico: $200 MXN. United Arab Emirates: 60 AED plus 5% VAT.",
        ],
      },
      {
        id: "when-taken",
        heading: "When Shopify takes it",
        paragraphs: [
          "As soon as a chargeback opens, Shopify withdraws the disputed amount and the fee from your Shopify Payments balance. You don't have to do anything, and it happens before anyone has looked at your evidence.",
          "If your balance can't cover it, Shopify takes it from your future payouts. In many countries, including the US, UK, Canada and Australia, Shopify can debit your bank account directly instead of waiting for the next payout.",
          "An inquiry is different. Shopify says no money is taken while the bank asks its questions. If the inquiry becomes a chargeback, the amount and the fee are taken then.",
        ],
        links: [{ href: "/guides/inquiry", label: "How to answer an inquiry before it becomes a chargeback" }],
      },
      {
        id: "get-it-back",
        heading: "When you get the fee back",
        paragraphs: [
          "Shopify's help center says that if you win, the disputed amount and the chargeback fee come back to you in your next payout after the decision. One older Shopify page says the fee refund can depend on your country or region, so check the payout after a win.",
          "If you lose, the fee stays with Shopify. If you accept the chargeback instead of fighting it, the fee isn't returned either. A partial win returns part of the disputed amount.",
        ],
      },
      {
        id: "real-cost",
        heading: "What a chargeback really costs",
        paragraphs: ["The fee is the smallest part. A lost chargeback costs you:"],
        bullets: [
          "The disputed amount, which the cardholder keeps.",
          "The chargeback fee.",
          "The product and the shipping, which usually don't come back.",
          "The processing fee on the original payment. Shopify Payments doesn't return it when you refund an order, so don't expect it back after a chargeback either.",
          "Your time, and a higher chargeback rate.",
        ],
        steps: [
          "Example: an $80 order in the US is disputed. Shopify takes $80 plus the $15 fee, so $95 leaves your balance.",
          "If you win, the $95 comes back in your next payout after the decision.",
          "If you lose, you're out $95 plus what the product and shipping cost you.",
        ],
      },
      {
        id: "rate",
        heading: "When chargebacks start costing more",
        paragraphs: [
          "Shopify watches your chargeback rate. If it reaches 1.5% or more over 90 days, counting disputes resolved through its network program, Shopify can enroll your store in its network dispute resolution program. Small stores below a minimum number of orders are left out.",
          "In the program, new Visa disputes under $500 USD are usually resolved automatically in the customer's favour, with the same per-dispute fee, and Shopify places a 10% reserve on your payouts. You leave once the rate drops below 1% and stays there for 30 days in a row.",
        ],
        links: [
          { href: "/guides/prevent-chargebacks", label: "How to prevent chargebacks on Shopify" },
        ],
      },
      {
        id: "fee-and-fighting",
        heading: "Should the fee change whether you fight?",
        paragraphs: [
          "No. It's taken whether you answer or not, and winning is the only way to get it back. Answering through Shopify costs nothing but your time. Decide on the two things that matter: can you show what the dispute's reason needs, and is the amount worth an hour of your time?",
          "If you pay a chargeback service a share of what it wins back, that cut usually costs far more than the fee. The calculator shows how much.",
        ],
        links: [
          { href: "/tools/should-i-fight", label: "Check whether a dispute is worth fighting" },
          { href: "/calculator", label: "Chargeback service fee calculator" },
          { href: "/compare/percentage-fee-chargeback-services", label: "Flat fee vs percentage chargeback services" },
        ],
      },
    ],
    headings: {
      evidence: "Ways to pay the fee less often",
      accept: "If you decide not to fight",
      mistakes: "Mistakes that cost more than the fee",
    },
    evidence: [
      { item: "Refund fair complaints before they become chargebacks", why: "A refund costs you the order. A chargeback costs the order plus the fee." },
      { item: "Answer every inquiry", why: "No money moves during an inquiry, and a clear answer can stop it becoming a chargeback." },
      { item: "Use a statement name customers recognize", why: "Customers who don't recognize a charge often dispute it instead of asking you." },
      { item: "Ship with tracking", why: "Delivery proof heads off “not received” claims and wins them when they happen." },
    ],
    accept:
      "Accepting closes the dispute in the cardholder's favour. The disputed amount and the fee don't come back, so only accept when your evidence can't answer the bank's claim or the amount is too small to be worth the time.",
    mistakes: [
      "Refunding the order after the chargeback opened. Shopify blocks refunds once a chargeback starts, because the money has already gone back.",
      "Not answering because “the fee is gone anyway”. Winning is the only way to get the fee back.",
      "Paying a percentage of every win to a service when the evidence was already in your Shopify admin.",
    ],
    faq: [
      {
        q: "How much is the Shopify chargeback fee in the US?",
        a: "$15 USD per chargeback with Shopify Payments, according to Shopify's help center. It's taken from your balance together with the disputed amount when the chargeback opens.",
      },
      {
        q: "Do I get the chargeback fee back if I win?",
        a: "Shopify's help center says the disputed amount and the fee are returned in your next payout after a win. One older Shopify page says this can depend on your country, so check that payout.",
      },
      {
        q: "Is there a fee for an inquiry?",
        a: "Shopify says no money is taken during an inquiry. If the bank turns it into a chargeback, the amount and the fee are taken at that point.",
      },
      {
        q: "Does refunding the customer avoid the fee?",
        a: "Before a chargeback opens, yes: a full refund means there's nothing left to charge back. After it opens, Shopify won't let you refund the order, and the fee has already been taken.",
      },
    ],
    closing:
      "StorePilot reads the order, payment checks and tracking from Shopify, tells you which chargebacks are worth fighting, and drafts the response for the ones that are.",
    related: ["shopify-chargeback-vs-refund", "deadlines", "prevent-chargebacks"],
  },
  {
    slug: "how-long-does-a-shopify-chargeback-take",
    group: "process",
    reasons: [],
    published: "2026-12-10",
    title: "How long does a Shopify chargeback take? The timeline from email to decision",
    short: "How long a chargeback takes, step by step",
    description:
      "From Shopify's dispute email to the bank's decision: your 7 to 21 day deadline, a review of up to 75 days, payouts after a win, and the second round.",
    claim:
      "Expect up to about three months from Shopify's first email to the bank's decision. You get 7 to 21 days of that to act, and the rest is waiting. Here is each step, with the times Shopify gives.",
    sections: [
      {
        id: "day-zero",
        heading: "Day 0: the dispute opens",
        paragraphs: [
          "The cardholder contacts their bank, the bank opens a dispute, and Shopify emails you. The dispute also shows on the order in your Shopify admin with its reason and due date.",
          "For a chargeback, Shopify withdraws the disputed amount and the chargeback fee from your balance straight away. For an inquiry, no money is taken yet: the bank is asking questions before deciding whether to file a chargeback.",
        ],
        links: [
          { href: "/guides/shopify-chargeback-what-to-do", label: "Got the email? What to do now" },
          { href: "/guides/shopify-chargeback-fee", label: "The chargeback fee and when it comes back" },
        ],
      },
      {
        id: "response-window",
        heading: "Days 1 to 21: your response window",
        paragraphs: [
          "The due date is usually 7 to 21 days after the dispute opens. It comes from the cardholder's bank and card network, so Shopify can't extend it. If no time is shown next to the date, the deadline is 11:59 PM on that day in your store's time zone.",
          "Use the first few days. Tracking pages, customer emails and screenshots of your product page take longer to find than you expect. You can save your response in Shopify and come back to it, but once you submit, you can't change it or add to it.",
        ],
        links: [
          { href: "/guides/deadlines", label: "Shopify chargeback deadlines" },
        ],
      },
      {
        id: "due-date",
        heading: "On the due date",
        paragraphs: [
          "Shopify's help center says that, with Shopify Payments, Shopify collects the order details it has (products, customer, addresses, payment checks, fulfillment and tracking, refunds) and sends them to the card company on the due date, even if you add nothing yourself.",
          "There's an exception. For some disputes Shopify shows “Not enough evidence to challenge this chargeback”, and if you don't add evidence before the due date, the chargeback is accepted automatically. Either way, order data on its own rarely answers the bank's claim, so don't rely on it.",
        ],
      },
      {
        id: "review",
        heading: "Up to 75 days: the bank reviews it",
        paragraphs: [
          "Once your response is in, the cardholder's bank reviews it. Shopify says this can take up to 75 days after you submit. Inquiries usually take 65 to 75 days to close, and can take longer.",
          "There's nothing more to send while you wait, and Shopify can't speed up or influence the decision. The bank decides.",
        ],
      },
      {
        id: "decision",
        heading: "The decision, and your money",
        bullets: [
          "Won: the disputed amount and the chargeback fee come back in your next payout after the decision.",
          "Partial win: part of the disputed amount comes back.",
          "Lost: the cardholder keeps the money and the fee isn't returned. There's no appeal through Shopify.",
        ],
      },
      {
        id: "second-round",
        heading: "After a win: the bank can dispute again",
        paragraphs: [
          "Shopify warns that winning the first round doesn't guarantee you keep the money. The cardholder's bank can dispute the same payment again, and you get a new due date in your Shopify admin. Card networks call this pre-arbitration. Answer it the same way, with anything new you have.",
          "If the customer instead withdraws the dispute with their bank, the update can take 30 to 90 days to reach Shopify.",
        ],
      },
    ],
    headings: {
      evidence: "The timeline at a glance",
      accept: "If you decide not to answer",
      mistakes: "Mistakes that cost time",
    },
    evidence: [
      { item: "Day 0", why: "Shopify emails you. For a chargeback, the amount and fee leave your balance." },
      { item: "Days 1 to 21", why: "Gather evidence and submit before the due date shown on the dispute." },
      { item: "Due date", why: "Your response goes to the card company. Nothing can be added after this." },
      { item: "Up to 75 days after you submit", why: "The cardholder's bank decides." },
      { item: "Next payout after a win", why: "The disputed amount and the fee come back." },
    ],
    accept:
      "If you can't answer the reason, you can accept the chargeback from the dispute in your Shopify admin. That ends it early: the cardholder keeps the money and the fee isn't returned. Don't refund the order instead.",
    mistakes: [
      "Starting on the last day and finding the tracking or emails are hard to get.",
      "Submitting early with half the evidence. There's no second chance to add to it.",
      "Contacting the cardholder's bank directly. Everything goes through your response in Shopify.",
      "Spending the refund money before the second round is over.",
    ],
    faq: [
      {
        q: "How long do I have to respond to a Shopify chargeback?",
        a: "Usually 7 to 21 days after the dispute opens. The exact due date is on the dispute in your Shopify admin and in Shopify's email.",
      },
      {
        q: "How long does the bank take to decide a Shopify chargeback?",
        a: "Shopify says up to 75 days after you submit your response. Inquiries usually take 65 to 75 days.",
      },
      {
        q: "When do I get the money back if I win?",
        a: "In your next Shopify Payments payout after the decision, together with the chargeback fee.",
      },
      {
        q: "Can Shopify extend my deadline or speed up the decision?",
        a: "No. The deadline comes from the card network and the cardholder's bank, and the bank makes the decision. Shopify can't change either.",
      },
    ],
    closing:
      "StorePilot sorts your disputes by due date, gathers the evidence from Shopify and drafts the response, so you can submit well inside the window.",
    related: ["deadlines", "inquiry", "shopify-chargeback-what-to-do"],
  },
  {
    slug: "shopify-chargeback-vs-refund",
    group: "money",
    reasons: [],
    published: "2026-12-10",
    title: "Chargeback vs refund: should you just refund the customer?",
    short: "Chargeback or refund: which costs less?",
    description:
      "When refunding a Shopify order costs less than a chargeback, when it's too late to refund, and what to do when a customer threatens to dispute.",
    claim:
      "A refund and a chargeback both send the money back to the customer. The difference is who decides, what it costs you, and when. Before a chargeback opens, a refund is often the cheaper move. Once it opens, Shopify won't let you refund, and you answer the dispute instead.",
    sections: [
      {
        id: "difference",
        heading: "What each one costs you",
        bullets: [
          "Refund: you decide. You lose the order amount, and Shopify Payments doesn't return the original processing fee. There's no chargeback fee, and it doesn't count toward your chargeback rate.",
          "Chargeback: the cardholder's bank decides. Shopify takes the amount and a chargeback fee (for example $15 in the US) right away. It counts toward your chargeback rate, and you only get the money and the fee back if you win.",
        ],
        links: [{ href: "/guides/shopify-chargeback-fee", label: "The chargeback fee by country" }],
      },
      {
        id: "when-to-refund",
        heading: "Before a chargeback: when refunding is the better move",
        paragraphs: ["Refund, or offer to, when the customer has a fair point and you'd lose the dispute anyway:"],
        bullets: [
          "You never shipped the order, or can't ship it.",
          "Tracking stopped before delivery, or the parcel was lost.",
          "The item was wrong or damaged and the customer wants their money, not a replacement.",
          "A subscription renewed after the customer asked to cancel.",
          "The customer was charged twice for one order.",
          "The order is small and your time is worth more.",
        ],
      },
      {
        id: "when-to-hold",
        heading: "When not to refund",
        paragraphs: [
          "If tracking shows delivery to the customer's address and the complaint doesn't match the evidence, you don't have to refund just because a chargeback is mentioned. Offer what your refund policy says, such as a return for a refund, and keep the conversation in writing. If they dispute anyway, those emails and your policy are your evidence.",
          "If you agree a partial refund, get the customer to confirm it in writing. If they still go to their bank, that message is what wins it.",
        ],
        links: [{ href: "/guides/product-unacceptable", label: "How to answer a “not as described” chargeback" }],
      },
      {
        id: "inquiry",
        heading: "During an inquiry",
        paragraphs: [
          "An inquiry is the bank asking questions before it decides on a chargeback, and no money has been taken yet. Shopify says you can still issue a full refund at this stage, and once the order is fully refunded the cardholder can't open a chargeback for it. A partial refund doesn't stop one.",
          "If you refund, say so in your inquiry response and include the refund's date and amount.",
        ],
        links: [{ href: "/guides/inquiry", label: "How to answer a Shopify Payments inquiry" }],
      },
      {
        id: "after-it-opens",
        heading: "After a chargeback opens: don't try to refund",
        paragraphs: [
          "Shopify doesn't let you refund an order once the cardholder has started a chargeback. The bank has already given the customer their money back, so a refund would pay them twice. Your choice now is to fight with evidence or accept the chargeback.",
          "If the customer tells you it was a mistake, ask them to withdraw the dispute with their bank and send you the bank's withdrawal letter. Still submit your evidence before the due date.",
        ],
        links: [
          { href: "/tools/should-i-fight", label: "Check whether it's worth fighting" },
        ],
      },
      {
        id: "already-refunded",
        heading: "You refunded, and still got a chargeback",
        paragraphs: [
          "This happens when a refund takes days to show on the customer's statement, or when they dispute before checking. Fight it: show the refund's date and amount, and that it went back to the same card. Shopify won't let you accept a chargeback on a payment you already refunded in full, because the customer would get the money twice.",
        ],
        links: [
          { href: "/guides/credit-not-processed", label: "How to answer a “credit not processed” chargeback" },
          { href: "/guides/duplicate-charge", label: "How to answer a “duplicate” chargeback" },
        ],
      },
    ],
    headings: {
      evidence: "Refund or fight: a quick check",
      accept: "If a chargeback has already opened",
      mistakes: "Mistakes that cost you twice",
    },
    evidence: [
      { item: "Has a chargeback opened?", why: "If yes, refunding is off the table. Fight or accept." },
      { item: "Is it an inquiry?", why: "A full refund now prevents the chargeback. Answer it either way." },
      { item: "Can you prove delivery and that the item matched its description?", why: "If yes, offer your policy, not an automatic refund." },
      { item: "Is the complaint fair, or the order small?", why: "Refund it. It costs less than a chargeback fee plus your time." },
    ],
    accept:
      "Accepting a chargeback costs the same as losing one: the customer keeps the money and the fee isn't returned. It's the right call when the complaint is fair, which is exactly when an early refund would have been cheaper. Next time, refund before the customer goes to the bank.",
    mistakes: [
      "Refunding after the chargeback opened, or trying to, instead of answering the dispute.",
      "Promising a refund and then not sending it. A customer who's waiting goes to their bank.",
      "Agreeing a partial refund only by phone, with nothing in writing.",
      "Refunding every complaint about a delivered order, which teaches repeat customers that a threat works.",
    ],
    faq: [
      {
        q: "Is it better to refund or let the chargeback happen?",
        a: "If the customer has a fair complaint, refund before a chargeback opens. A refund costs you the order. A chargeback costs the order plus a fee, and counts against your chargeback rate.",
      },
      {
        q: "Can I refund an order after a chargeback is filed on Shopify?",
        a: "No. Shopify blocks refunds once a chargeback has started, because the bank has already returned the money to the customer. Answer the dispute or accept it instead.",
      },
      {
        q: "Does a refund stop an inquiry from becoming a chargeback?",
        a: "A full refund does: Shopify says the cardholder can't open a chargeback on a fully refunded order. A partial refund doesn't stop one.",
      },
      {
        q: "Do I get the processing fee back when I refund?",
        a: "No. Shopify Payments doesn't return the original card processing fee when you refund an order.",
      },
    ],
    closing:
      "StorePilot tells you, for every dispute, whether your evidence is strong enough to fight or whether accepting is cheaper, and drafts the response when it's worth it.",
    related: ["inquiry", "credit-not-processed", "shopify-chargeback-fee"],
  },
  {
    slug: "friendly-fraud-shopify",
    group: "money",
    reasons: [],
    published: "2026-12-10",
    demoReason: "FRAUDULENT",
    title: "Friendly fraud on Shopify: how to spot it and win",
    short: "Friendly fraud: how to spot it and win",
    description:
      "When the real cardholder disputes an order they placed. The signs of friendly fraud on Shopify, the evidence that wins it, and how to see less of it.",
    claim:
      "Friendly fraud is a chargeback filed by the real cardholder: they placed the order, received it, and told their bank otherwise. Sometimes it's a forgotten purchase or a family member, sometimes it's on purpose. It usually arrives as “fraudulent” or “unrecognized”, and unlike real fraud it can often be won, because the evidence points back at the cardholder.",
    sections: [
      {
        id: "what-it-looks-like",
        heading: "What friendly fraud looks like",
        bullets: [
          "The customer doesn't recognize your store's name on their statement and reports the charge as fraud.",
          "A partner or child used the card, and the cardholder didn't know.",
          "The customer regrets the purchase and finds “I didn't make this” easier than a return.",
          "The parcel was delivered, and the customer says it wasn't, to keep the item and the money.",
        ],
      },
      {
        id: "signs",
        heading: "Signs it was the real cardholder",
        paragraphs: ["Look at the order and its payment details in your Shopify admin. Each of these points back at the cardholder:"],
        bullets: [
          "The address check (AVS) fully matched and the security code (CVV) matched.",
          "The order was delivered to the billing address, or to an address the customer used before.",
          "The same card or customer has earlier orders that were paid and never disputed.",
          "The customer signed in to their account, or the IP address is in their area.",
          "The customer emailed you about the order after buying it, for example to ask about shipping.",
          "For digital products: the customer downloaded or used what they bought.",
        ],
      },
      {
        id: "real-fraud",
        heading: "Signs it was real fraud",
        paragraphs: [
          "Accept these rather than spend time on them: AVS or CVV failed or wasn't checked, the order shipped to an address unrelated to the cardholder, the customer is new, and the order was large or rushed. A stolen card looks like that, and the bank will side with the cardholder.",
        ],
      },
      {
        id: "win",
        heading: "How to win a friendly fraud chargeback",
        steps: [
          "Check the reason on the dispute. Friendly fraud usually comes in as “fraudulent” or “unrecognized”, and each has its own guide.",
          "Collect the payment checks from the order's payment details: the AVS and CVV results, card brand and last four digits, and the IP address.",
          "Get proof of delivery from the carrier: the delivered scan, the date and the city, at the billing address if possible.",
          "List the customer's earlier orders that weren't disputed, with dates and amounts.",
          "Add any messages from the customer about this order.",
          "Write a short letter that connects them: the cardholder's own card details were used, the order went to their address, and they've bought from you before without a problem.",
        ],
        links: [
          { href: "/guides/fraudulent", label: "How to answer a “fraudulent” chargeback" },
          { href: "/guides/unrecognized-charge", label: "How to answer an “unrecognized” chargeback" },
          { href: "/tools/response-letter?reason=FRAUDULENT", label: "Write the letter with the free tool" },
        ],
      },
      {
        id: "visa-ce3",
        heading: "Visa fraud disputes and Compelling Evidence 3.0",
        paragraphs: [
          "For Visa fraud disputes, Visa's Compelling Evidence 3.0 rule can move the loss back to the cardholder's bank when the same card has at least two earlier orders from 120 to 365 days before, not disputed, that share details with the disputed one, such as the IP address, device or shipping address. Shopify labels Visa fraud disputes whose orders meet it.",
          "If your store is in the US, some Shop Pay orders are covered by Shopify Protect, which reimburses eligible fraudulent and unrecognized chargebacks. Check whether the order shows as protected before you spend time on it.",
        ],
        links: [
          { href: "/reason-codes/visa-10-4", label: "Visa 10.4: online fraud" },
          { href: "/reason-codes/mastercard-4837", label: "Mastercard 4837: no cardholder authorization" },
        ],
      },
      {
        id: "contact",
        heading: "Should you contact the customer?",
        paragraphs: [
          "Often, yes, as long as you're polite and don't accuse anyone. Send the order details, what was bought, where it went and how the charge appears on their statement. Many people simply didn't recognize the name. If they agree it was theirs, ask them to withdraw the dispute with their bank. Still submit your evidence before the due date, because a promise to withdraw isn't a withdrawal, and Shopify says a withdrawal letter doesn't speed up Visa fraud disputes or any American Express dispute.",
        ],
      },
      {
        id: "fewer",
        heading: "How to see less of it",
        bullets: [
          "Set a statement name customers recognize, in your Shopify Payments settings.",
          "Say in the order confirmation how the charge will appear on their statement.",
          "Ship with tracking, and ask for a signature on expensive orders.",
          "Make your refund policy easy to find, so asking you is easier than asking the bank.",
          "Cancel future orders from a customer who disputed a delivered order, before you ship them.",
        ],
        links: [{ href: "/guides/prevent-chargebacks", label: "How to prevent chargebacks on Shopify" }],
      },
    ],
    headings: {
      evidence: "Evidence that wins friendly fraud, strongest first",
      accept: "When to accept instead",
      mistakes: "Mistakes that lose friendly fraud disputes",
    },
    evidence: [
      { item: "AVS and CVV matched", why: "Whoever paid knew the cardholder's billing address and had the card." },
      { item: "Delivered to the cardholder's address", why: "The goods went to the person disputing the charge." },
      { item: "Earlier undisputed orders", why: "The same customer or card paid before and didn't complain. For Visa, this is what Compelling Evidence 3.0 looks for." },
      { item: "The customer's own messages", why: "An email asking where the parcel is shows they knew about the order." },
      { item: "IP address and account sign-in", why: "The order came from the customer's usual area or their own account." },
    ],
    accept:
      "If the payment checks failed, the order went to an unrelated address and there's no history with the customer, it was probably a stolen card. Accept it, and tighten your fraud review so the next one is cancelled before it ships.",
    mistakes: [
      "Calling the customer a fraudster in the letter. Stick to the facts and let them speak.",
      "Pointing at Shopify's fraud analysis instead of the AVS, CVV, delivery and order history behind it.",
      "Leaving out earlier orders because they seem unrelated. They're often the strongest evidence.",
      "Waiting for the customer to withdraw instead of submitting evidence.",
    ],
    faq: [
      {
        q: "What is friendly fraud?",
        a: "A chargeback filed by the real cardholder for a purchase they made or benefited from, either by mistake (a forgotten order, a family member) or on purpose to keep the item and the money.",
      },
      {
        q: "Can you win a friendly fraud chargeback on Shopify?",
        a: "Often, when the AVS and CVV checks matched, the order was delivered to the cardholder's address, and they have earlier undisputed orders. The cardholder's bank decides, so there's no guarantee.",
      },
      {
        q: "What is Visa Compelling Evidence 3.0?",
        a: "A Visa rule for online fraud disputes. If the card has at least two earlier undisputed orders from 120 to 365 days before that share details such as IP address, device or shipping address with the disputed order, the loss can move back to the cardholder's bank.",
      },
      {
        q: "Does Shopify Protect cover friendly fraud?",
        a: "For US stores, Shopify Protect covers eligible Shop Pay orders against fraudulent and unrecognized chargebacks. Check the order in your Shopify admin to see whether it's protected.",
      },
    ],
    closing:
      "StorePilot pulls the AVS and CVV results, delivery proof and the customer's order history from Shopify, scores the fraud dispute, and drafts the letter that ties them together.",
    related: ["fraudulent", "unrecognized-charge", "prevent-chargebacks"],
  },
];

export function guideForReason(reason: string): Guide | undefined {
  return GUIDES.find((g) => (g.reasons as string[]).includes(reason));
}

export function guideBySlug(slug: string | undefined): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}

/** Short title for cards and link lists: "How to answer a “x” chargeback on Shopify" becomes "“x”". */
export function cardTitle(guide: Guide): string {
  return guide.short ?? guide.title.replace(/^How to answer an? /, "").replace(/ chargeback on Shopify$/, "");
}

/** The guide's related guides, in the order given, skipping slugs that don't exist. */
export function relatedGuides(guide: Guide): Guide[] {
  return (guide.related ?? []).map((slug) => guideBySlug(slug)).filter((g): g is Guide => !!g && g.slug !== guide.slug);
}

export const PILLAR_SLUG = "shopify-chargeback-what-to-do";

/** The "start here" guide for merchants who just got a dispute email. */
export function pillarGuide(): Guide {
  return guideBySlug(PILLAR_SLUG)!;
}

/** One guide per reason group, in the order they appear: what the pillar page links to. */
export function reasonGuides(): Guide[] {
  return GUIDES.filter((g) => g.group === "reason");
}

export function guidePath(guide: Pick<Guide, "slug">): string {
  return `/guides/${guide.slug}`;
}

export function guideDates(guide: Guide): { published: string; updated: string } {
  const published = guide.published ?? GUIDES_PUBLISHED;
  const updated = guide.updated ?? GUIDES_UPDATED;
  return { published, updated: updated < published ? published : updated };
}

/** schema.org Article for a guide, with dates, author and image. "<" is escaped so the JSON can't close its script tag. */
export function guideJsonLd(guide: Guide, url: string, origin = new URL(url).origin): string {
  const { published, updated } = guideDates(guide);
  return jsonLd(
    articleData({ title: guide.title, description: guide.description, url, origin, published, modified: updated }),
  );
}

/** FAQPage JSON-LD for a guide's questions, or null when it has none. */
export function guideFaqJsonLd(guide: Guide): string | null {
  return guide.faq?.length ? jsonLd(faqPageData(guide.faq)) : null;
}

/** DefinedTermSet JSON-LD for the glossary, or null for other guides. */
export function guideGlossaryJsonLd(guide: Guide, url: string): string | null {
  if (!guide.glossary?.length) return null;
  return jsonLd(
    definedTermSetData(
      guide.title,
      url,
      guide.glossary.map((t) => ({ id: t.id, term: t.term, definition: t.definition })),
    ),
  );
}

/** Every link a guide's sections and glossary point at, in order. */
export function guideLinks(guide: Guide): GuideLink[] {
  return [...(guide.sections ?? []).flatMap((s) => s.links ?? []), ...(guide.glossary ?? []).flatMap((t) => t.links ?? [])];
}

/** Breadcrumbs for a guide page: StorePilot > Chargeback guides > this guide. */
export function guideBreadcrumbJsonLd(guide: Guide, origin: string): string {
  return jsonLd(
    breadcrumbData(origin, [
      { name: "Chargeback guides", path: "/guides" },
      { name: cardTitle(guide).replace(/[“”]/g, '"'), path: guidePath(guide) },
    ]),
  );
}

// --- example letters ---------------------------------------------------------

/**
 * A made-up order the example letters are written for. Each reason guide adds
 * the details its reason needs in `example`.
 */
export const EXAMPLE_ORDER: Partial<LetterInput> = {
  storeName: "Fern & Field Supply",
  supportEmail: "help@fernandfield.example",
  orderNumber: "1042",
  orderDate: "2026-10-02",
  amount: "86.00",
  currency: "USD",
  customerName: "Jordan Lee",
  items: "1 x Waxed canvas tote bag (olive)",
  shippedDate: "2026-10-03",
  carrier: "USPS",
  trackingNumber: "9400111899223344556677",
  deliveryDate: "2026-10-07",
  deliveredTo: "1428 Elm Street, Springfield, IL 62704",
  addressMatch: "yes",
  priorOrders: "2",
};

/** The free letter tool's output for this guide's reason and a realistic order, or null for process guides. */
export function exampleLetter(guide: Guide): LetterResult | null {
  const reason = guide.reasons[0];
  if (!reason) return null;
  return generateLetter({ ...EXAMPLE_ORDER, ...guide.example, reason });
}
