// What each Shopify dispute status is called in front of the merchant: the
// inbox, the dispute page and the CSV export all use these words. Client-safe.

export const STATUS_LABEL: Record<string, string> = {
  NEEDS_RESPONSE: "Needs response",
  UNDER_REVIEW: "Submitted",
  CHARGE_REFUNDED: "Refunded",
  ACCEPTED: "Accepted",
  WON: "Won",
  LOST: "Lost",
};
