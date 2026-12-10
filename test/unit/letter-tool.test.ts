import { describe, expect, it } from "vitest";
import { DISPUTE_REASONS } from "../../app/lib/disputes/types";
import {
  fieldsFor,
  formatAmount,
  formatDay,
  generateLetter,
  LETTER_DEFAULTS,
  LETTER_FIELDS,
  LETTER_REASONS,
  parseReason,
  type LetterInput,
} from "../../app/lib/letter-tool";
import { sitemapXml } from "../../app/routes/sitemap[.]xml";

const FULL: LetterInput = {
  ...LETTER_DEFAULTS,
  storeName: "Acme Outfitters",
  supportEmail: "help@acme.example",
  orderNumber: "1042",
  orderDate: "2026-10-02",
  amount: "120",
  currency: "USD",
  customerName: "Jordan Lee",
  items: "1 x Waxed canvas jacket (M, olive)",
  shippedDate: "2026-10-03",
  carrier: "UPS",
  trackingNumber: "1Z999AA10123456784",
  deliveryDate: "2026-10-07",
  deliveredTo: "12 Elm St, Portland, 97201",
  addressMatch: "yes",
  avs: "match",
  cvv: "match",
  ipLocation: "Portland, Oregon, US",
  priorOrders: "3",
  statementName: "ACME OUTFITTERS",
  productDescription: "Waxed cotton canvas, olive, true to size",
  refundPolicy: "Returns accepted within 30 days of delivery, unused",
  returnStatus: "no_contact",
  refundAmount: "",
  refundDate: "",
  subscriptionTerms: "Cancel any time before the renewal date",
  renewalDate: "2026-10-01",
  cancelStatus: "none_before",
  cancelDate: "",
  otherOrderNumber: "1043",
  otherOrderDate: "2026-10-02",
  orderDifferences: "Different sizes and shipping addresses",
  contactNotes: "Customer emailed on Oct 9 to say thanks",
};

const BLANK: LetterInput = { ...LETTER_DEFAULTS };

function sloppy(text: string) {
  return [
    /undefined/,
    /\bnull\b/,
    /NaN/,
    /\[object/,
    / {2}/, // double spaces
    / [.,]/, // space before punctuation
    /\.\./, // doubled full stops
    /,\./,
    /\n{3,}/, // empty paragraphs
    /\(\s*\)/,
    /""/,
  ].filter((re) => re.test(text));
}

describe("response letter generator", () => {
  it("offers every Shopify dispute reason exactly once", () => {
    expect(LETTER_REASONS.map((r) => r.reason).sort()).toEqual([...DISPUTE_REASONS].sort());
  });

  for (const { reason } of LETTER_REASONS) {
    for (const inquiry of [false, true]) {
      it(`writes a clean ${inquiry ? "inquiry" : "chargeback"} letter for ${reason}, full and blank`, () => {
        for (const base of [FULL, BLANK]) {
          const r = generateLetter({ ...base, reason, inquiry });
          expect(r.letter.length).toBeGreaterThan(200);
          expect(sloppy(r.letter), r.letter).toEqual([]);
          expect(sloppy(r.subject)).toEqual([]);
          expect(r.letter.startsWith("To the dispute team,")).toBe(true);
          expect(r.letter).toMatch(/Sincerely,\n/);
          expect(r.letter).not.toMatch(/^- Your /m); // the letter is written by the store
          expect(r.checklist.length).toBeGreaterThanOrEqual(3);
          for (const c of r.checklist) {
            expect(c.item).toBeTruthy();
            expect(c.why).toBeTruthy();
          }
          for (const t of r.tips) expect(sloppy(t)).toEqual([]);
        }
      });
    }
  }

  it("fills in the facts it is given", () => {
    const r = generateLetter({ ...FULL, reason: "PRODUCT_NOT_RECEIVED" });
    expect(r.letter).toContain("Jordan Lee placed order #1042 with Acme Outfitters on October 2, 2026");
    expect(r.letter).toContain("$120.00");
    expect(r.letter).toContain("with UPS, tracking number 1Z999AA10123456784");
    expect(r.letter).toContain("delivered to 12 Elm St, Portland, 97201 on October 7, 2026");
    expect(r.letter).toContain("3 earlier orders");
    expect(r.letter).toContain("contact us at help@acme.example");
    expect(r.letter).toContain("- Carrier proof of delivery");
    expect(r.subject).toBe("Chargeback response: order #1042, $120.00 (Product not received)");
  });

  it("omits empty optional fields instead of leaving gaps", () => {
    const r = generateLetter({ ...BLANK, reason: "PRODUCT_NOT_RECEIVED", storeName: "Acme", orderNumber: "#7" });
    expect(r.letter).toContain("The cardholder placed order #7 with Acme.");
    expect(r.letter).not.toContain("We shipped");
    expect(r.letter).not.toContain("- Emails or chats");
    expect(r.letter).not.toContain("tracking number");
    expect(r.letter).not.toContain("contact us at");
    expect(r.letter).not.toContain("a total of");
    expect(r.letter).not.toMatch(/ on \.| for \.| with \./);
    // Evidence the merchant doesn't have isn't listed as attached.
    expect(r.letter).not.toContain("- Carrier proof of delivery");
    expect(r.letter).toContain("- Our shipping policy");
  });

  it("uses visible placeholders for the store and order when they're missing", () => {
    const r = generateLetter(BLANK);
    expect(r.letter).toContain("[your store name]");
    expect(r.letter).toContain("[order number]");
    expect(r.tips[0]).toMatch(/store name/);
  });

  it("keeps HTML-looking input as plain text", () => {
    const evil = `<script>alert("x")</script><img src=x onerror=alert(1)>`;
    const r = generateLetter({ ...FULL, storeName: evil, contactNotes: `<b>bold</b> & "quoted"` });
    expect(r.letter).toContain(`<script>alert("x")</script>`);
    expect(r.letter).toContain(`<b>bold</b> & "quoted"`);
    expect(r.letter).not.toContain("&lt;");
    expect(r.letter).not.toContain("&amp;");
  });

  it("strips control characters, collapses whitespace and caps length", () => {
    const r = generateLetter({ ...BLANK, storeName: "  Acme\u0000\u202E  \n\t Shop  ", contactNotes: "word ".repeat(1000) });
    expect(r.letter).toContain("Sincerely,\nAcme Shop");
    // eslint-disable-next-line no-control-regex -- checking that NUL never reaches the letter
    expect(r.letter).not.toMatch(/[\u0000\u202E]/);
    expect(r.letter.length).toBeLessThan(4000);
  });

  it("ignores values outside the allowed options", () => {
    const r = generateLetter({
      ...BLANK,
      reason: "NOT_A_REASON" as never,
      avs: "hacked" as never,
      currency: "XYZ",
      amount: "50",
      returnStatus: "x" as never,
    });
    expect(r.kind).toBe("not_received");
    expect(r.letter).toContain("$50.00");
    expect(sloppy(r.letter)).toEqual([]);
  });

  it("argues the payment checks for fraud, and leaves failed checks out", () => {
    const good = generateLetter({ ...FULL, reason: "FRAUDULENT" });
    expect(good.letter).toContain("address verification (AVS) check matched");
    expect(good.letter).toContain("security code (CVV) matched");
    expect(good.letter).toContain("authorized this purchase");
    const bad = generateLetter({ ...FULL, reason: "FRAUDULENT", avs: "no_match", cvv: "no_match" });
    expect(bad.letter).not.toContain("AVS");
    expect(bad.letter).not.toContain("CVV");
    expect(bad.tips.join(" ")).toMatch(/failed AVS or CVV/);
  });

  it("mentions the statement name for unrecognized charges", () => {
    const r = generateLetter({ ...FULL, reason: "UNRECOGNIZED" });
    expect(r.letter).toContain(`appears on the cardholder's statement as "ACME OUTFITTERS"`);
  });

  it("states an existing refund for credit not processed", () => {
    const r = generateLetter({
      ...FULL,
      reason: "CREDIT_NOT_PROCESSED",
      returnStatus: "returned_refunded",
      refundAmount: "120",
      refundDate: "2026-10-20",
    });
    expect(r.letter).toContain("already been refunded");
    expect(r.letter).toContain("we refunded $120.00 on October 20, 2026");
  });

  it("notes a cancellation dated after the renewal", () => {
    const r = generateLetter({
      ...FULL,
      reason: "SUBSCRIPTION_CANCELLED",
      cancelStatus: "",
      cancelDate: "2026-10-05",
      renewalDate: "2026-10-01",
    });
    expect(r.letter).toContain("The customer cancelled on October 5, 2026, after this charge was made.");
  });

  it("points at the other order for duplicates", () => {
    const r = generateLetter({ ...FULL, reason: "DUPLICATE" });
    expect(r.letter).toContain("order #1043, placed on October 2, 2026, which is a separate purchase");
  });

  it("writes an inquiry answer rather than a chargeback rebuttal", () => {
    const r = generateLetter({ ...FULL, inquiry: true });
    expect(r.subject.startsWith("Inquiry response")).toBe(true);
    expect(r.letter).toContain("closed without a chargeback");
    expect(r.letter).not.toContain("reversed");
  });

  it("shows only the fields that matter for a reason", () => {
    const keys = (k: Parameters<typeof fieldsFor>[0]) => fieldsFor(k).map((f) => f.key);
    expect(keys("not_received")).toContain("trackingNumber");
    expect(keys("not_received")).not.toContain("avs");
    expect(keys("fraudulent")).toContain("avs");
    expect(keys("credit_not_processed")).not.toContain("trackingNumber");
    expect(keys("subscription_cancelled")).toContain("renewalDate");
    expect(keys("duplicate")).toContain("otherOrderNumber");
    const all = LETTER_FIELDS.map((f) => f.key);
    expect(new Set(all).size).toBe(all.length);
  });

  it("formats dates, amounts and reason parameters", () => {
    expect(formatDay("2026-02-30")).toBe("2026-02-30");
    expect(formatDay("2026-11-02")).toBe("November 2, 2026");
    expect(formatDay("last Tuesday")).toBe("last Tuesday");
    expect(formatAmount("1,250.5", "EUR")).toBe("€1,250.50");
    expect(formatAmount("0", "USD")).toBe("");
    expect(formatAmount("about 50", "USD")).toBe("about 50");
    expect(parseReason("product-not-received")).toBe("PRODUCT_NOT_RECEIVED");
    expect(parseReason("fraudulent")).toBe("FRAUDULENT");
    expect(parseReason("nope")).toBeUndefined();
    expect(parseReason(null)).toBeUndefined();
  });

  it("is listed in the sitemap", () => {
    expect(sitemapXml("https://storepilot.example")).toContain("<loc>https://storepilot.example/tools/response-letter</loc>");
  });
});

describe("summary line only claims what was entered", () => {
  const bare = (reason: LetterInput["reason"]) =>
    generateLetter({ ...LETTER_DEFAULTS, reason, storeName: "Acme", orderNumber: "1" }).letter;

  it("stays neutral with nothing filled in", () => {
    for (const r of LETTER_REASONS.map((o) => o.reason)) {
      const letter = bare(r);
      expect(letter).not.toMatch(/matched its description/);
      expect(letter).not.toMatch(/legitimate, delivered/);
      expect(letter).not.toMatch(/No refund was due/);
      expect(letter).not.toMatch(/before any cancellation took effect/);
      expect(letter).not.toMatch(/shipped to the address the customer gave us/);
      expect(letter).not.toMatch(/indicate the cardholder/);
      expect(letter).not.toMatch(/separate orders/);
    }
  });

  it("keeps the stronger summary when the facts back it", () => {
    expect(generateLetter({ ...FULL, reason: "PRODUCT_NOT_RECEIVED" }).letter).toMatch(/carrier confirms it was delivered/);
    expect(generateLetter({ ...FULL, reason: "FRAUDULENT" }).letter).toMatch(/indicate the cardholder placed this order/);
    expect(generateLetter({ ...FULL, reason: "SUBSCRIPTION_CANCELLED", cancelStatus: "after_charge" }).letter).toMatch(
      /before any cancellation took effect/,
    );
  });
});
