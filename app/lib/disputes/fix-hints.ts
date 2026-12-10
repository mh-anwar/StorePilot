// What a merchant can do about each weak or missing evidence item, and how
// complete the evidence is overall. Client-safe: used by the dispute page.

import type { EvidenceItem } from "./types";

export interface FixHint {
  text: string;
  /**
   * "refresh": fixed in Shopify, then picked up by rebuilding the pack.
   * "settings": fixed in StorePilot's settings, then rebuilding the pack.
   * "response": can't be changed now; say it in the written response instead.
   */
  kind: "refresh" | "settings" | "response";
}

const REFRESH = "then press Refresh evidence here.";
const NOTES = "Your notes for the bank";

/** null for strong items: nothing to fix. */
export function fixHint(item: EvidenceItem): FixHint | null {
  if (item.status === "strong") return null;
  const missing = item.status === "missing";
  switch (item.key) {
    case "delivery":
      if (missing) {
        return {
          kind: "refresh",
          text: `If the order did ship, mark it fulfilled in Shopify with the tracking number, ${REFRESH} If it never shipped, a refund usually costs less than fighting.`,
        };
      }
      if (/without a tracking number/.test(item.detail)) {
        return { kind: "refresh", text: `Add the tracking number to the fulfillment in Shopify (open the order, then Add tracking), ${REFRESH}` };
      }
      return {
        kind: "response",
        text: "Check the carrier's tracking page. If it shows delivered, put the delivery date, time and place in the response; if the carrier updates Shopify, Refresh evidence picks it up.",
      };
    case "tracking":
      return { kind: "refresh", text: `Add the tracking number to the fulfillment in Shopify (open the order, then Add tracking), ${REFRESH}` };
    case "address_match":
      return {
        kind: "response",
        text: `Can't be changed now. If the customer asked you to ship somewhere else, or it's a gift, say so in ${NOTES} and quote their message.`,
      };
    case "avs":
    case "cvv":
      return {
        kind: "response",
        text: "This comes from the card payment and can't be added now. Lean on delivery proof and the customer's history in the response.",
      };
    case "history":
      return {
        kind: "response",
        text: `Can't be changed. If you've emailed or chatted with this customer about the order, add it to ${NOTES}: it shows they knew about the purchase.`,
      };
    case "ip":
      return {
        kind: "response",
        text: "Not recorded for point-of-sale or draft orders. If the customer signed in to their account to buy, mention it in the response.",
      };
    case "refund_policy":
    case "shipping_policy":
      return {
        kind: "settings",
        text: missing
          ? `Publish the policy in Shopify (Settings, then Policies) or paste it into StorePilot's settings, ${REFRESH}`
          : `Banks look for clear terms. Add the full policy in Shopify or in StorePilot's settings, ${REFRESH}`,
      };
    case "terms":
      return {
        kind: "refresh",
        text: missing
          ? `Publish terms of service with your cancellation rules in Shopify (Settings, then Policies), ${REFRESH}`
          : `Your terms are very short. Spell out cancellation and renewal rules in Shopify (Settings, then Policies), ${REFRESH}`,
      };
    case "refund":
      return missing
        ? {
            kind: "refresh",
            text: `If you refunded outside Shopify, record it on the order, ${REFRESH} If the customer is owed a refund, refunding and accepting usually costs less than losing.`,
          }
        : {
            kind: "response",
            text: "Explain in the response why only part was refunded, for example a return that arrived used or incomplete.",
          };
    case "product":
      return {
        kind: "response",
        text: "Describe exactly what was sold in the response (model, size, color). Adding SKUs or variant names to products in Shopify helps with future disputes.",
      };
    case "digital_delivery":
      return {
        kind: "refresh",
        text: `Mark the order fulfilled in Shopify once the download, code or access was sent, ${REFRESH} Add download or sign-in records to ${NOTES}.`,
      };
    case "returns":
      return missing
        ? { kind: "refresh", text: `Finish the open return in Shopify (refund it or decline it with a reason), ${REFRESH}` }
        : {
            kind: "response",
            text: `Say what happened with the return in ${NOTES}: when it arrived, its condition, and the refund policy rule it was judged by.`,
          };
    case "communication":
      return {
        kind: "response",
        text: `Staff comments stay private. Copy the customer's own emails or messages, with dates, into ${NOTES}.`,
      };
    case "risk":
      return {
        kind: "response",
        text: "Shopify's fraud rating is set at checkout and can't be changed. It is never sent to the bank; lean on delivery proof and the customer's history.",
      };
    case "visa_ce3":
      return {
        kind: "response",
        text: `StorePilot compares IP and shipping addresses only. Visa also accepts a matching device ID or account sign-in; if you keep those records for this customer's earlier orders on the same card, add them to ${NOTES}.`,
      };
    default:
      return null;
  }
}

export interface EvidenceProgress {
  strong: number;
  weak: number;
  missing: number;
  total: number;
  /** Items that the merchant can still improve in Shopify or settings, then refresh. */
  fixable: number;
}

export function evidenceProgress(checklist: EvidenceItem[]): EvidenceProgress {
  let strong = 0, weak = 0, missing = 0, fixable = 0;
  for (const item of checklist) {
    if (item.status === "strong") strong++;
    else if (item.status === "weak") weak++;
    else missing++;
    const hint = fixHint(item);
    if (hint && hint.kind !== "response") fixable++;
  }
  return { strong, weak, missing, total: checklist.length, fixable };
}
