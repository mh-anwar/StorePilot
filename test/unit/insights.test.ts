import { describe, expect, it } from "vitest";
import {
  buildInsights,
  previewInsights,
  reasonAction,
  signatureThreshold,
  type InsightRow,
  type InsightSnapshot,
} from "../../app/lib/disputes/insights";
import { GUIDES, guidePath } from "../../app/lib/guides";
import { DISPUTE_REASONS } from "../../app/lib/disputes/types";

const NOW = new Date("2026-12-10T12:00:00Z");
let n = 0;

function snap(over: Partial<InsightSnapshot> = {}): InsightSnapshot {
  return {
    createdAt: "2026-11-01T00:00:00Z",
    orderName: "#1001",
    sourceName: "web",
    customer: null,
    shippingAddress: { country: "Canada", countryCode: "CA" },
    lineItems: [{ title: "Wool hat", variantTitle: null, sku: null, quantity: 1, unitPriceCents: 4000, requiresShipping: true }],
    ...over,
  };
}

function row(over: Partial<InsightRow> = {}): InsightRow {
  n++;
  return {
    id: `d${n}`,
    status: "NEEDS_RESPONSE",
    reason: "PRODUCT_NOT_RECEIVED",
    amountCents: 10000,
    currencyCode: "USD",
    initiatedAt: "2026-11-11T00:00:00Z",
    orderName: `#${1000 + n}`,
    customerId: null,
    // Answered unless a test says otherwise (unanswered ones stay out of win rates).
    evidenceSentOn: "2026-11-12T00:00:00Z",
    snapshot: null,
    ...over,
  };
}

const guideHrefs = new Set(GUIDES.map(guidePath));

describe("buildInsights", () => {
  it("is empty for a shop with no disputes", () => {
    const i = buildInsights([], NOW);
    expect(i.total).toBe(0);
    expect(i.reasons.rows).toEqual([]);
    expect(i.reasons.action).toBeNull();
    expect(i.repeat).toEqual({ rows: [], action: null });
    expect(i.products).toEqual({ rows: [], action: null });
    expect(i.places.action).toBeNull();
    expect(i.timing).toEqual({ medianDays: null, sample: 0, action: null });
    expect(i.winRates).toEqual({ rows: [], action: null });
  });

  it("describes a single dispute with a pack", () => {
    const i = buildInsights([row({ status: "WON", snapshot: snap() })], NOW);
    expect(i.total).toBe(1);
    expect(i.withPack).toBe(1);
    expect(i.reasons.rows).toEqual([
      { reason: "PRODUCT_NOT_RECEIVED", label: expect.any(String), count: 1, amounts: [{ currencyCode: "USD", cents: 10000, count: 1 }] },
    ]);
    expect(i.repeat.rows).toEqual([]);
    expect(i.products.rows).toEqual([{ label: "Wool hat", count: 1 }]);
    expect(i.places.countries).toEqual([{ label: "Canada", count: 1 }]);
    expect(i.places.channels).toEqual([{ label: "Online store", count: 1 }]);
    expect(i.timing.medianDays).toBe(10);
    expect(i.winRates.rows).toEqual([expect.objectContaining({ won: 1, lost: 0, winRate: 100 })]);
    for (const a of [i.reasons.action, i.products.action, i.places.action, i.timing.action, i.winRates.action]) {
      expect(a).not.toBeNull();
      expect(guideHrefs).toContain(a!.href);
    }
  });

  it("leaves out disputes older than 12 months", () => {
    const i = buildInsights([row({ initiatedAt: "2025-11-01T00:00:00Z" }), row()], NOW);
    expect(i.total).toBe(1);
  });

  it("finds a customer behind two disputes, by order name, without their details", () => {
    const rows = [
      row({ customerId: "gid://shopify/Customer/7", orderName: "#1010", initiatedAt: "2026-10-01T00:00:00Z" }),
      // No customerId on the row: falls back to the pack's customer.
      row({
        orderName: "#1020",
        snapshot: snap({
          customer: { id: "gid://shopify/Customer/7", firstName: "Ann", lastName: "Lee", email: "ann@example.com", ordersCount: 2, totalSpentCents: 0, createdAt: null },
        }),
      }),
      row({ customerId: "gid://shopify/Customer/8" }),
    ];
    const i = buildInsights(rows, NOW);
    expect(i.repeat.rows).toHaveLength(1);
    expect(i.repeat.rows[0].count).toBe(2);
    expect(i.repeat.rows[0].orders.map((o) => o.orderName)).toEqual(["#1010", "#1020"]);
    expect(JSON.stringify(i)).not.toMatch(/ann@example\.com|Ann|Customer\/7/);
    expect(i.repeat.action?.href).toBe("/guides/prevent-chargebacks");
  });

  it("keeps each currency apart and never adds them up", () => {
    const i = buildInsights(
      [
        row({ amountCents: 10000, currencyCode: "USD" }),
        row({ amountCents: 5000, currencyCode: "EUR" }),
        row({ amountCents: 2500, currencyCode: "USD" }),
      ],
      NOW,
    );
    expect(i.reasons.rows[0].count).toBe(3);
    expect(i.reasons.rows[0].amounts).toEqual([
      { currencyCode: "USD", cents: 12500, count: 2 },
      { currencyCode: "EUR", cents: 5000, count: 1 },
    ]);
  });

  it("counts products, places and timing only from disputes with a pack", () => {
    const i = buildInsights([row({ snapshot: snap() }), row(), row()], NOW);
    expect(i.total).toBe(3);
    expect(i.withPack).toBe(1);
    expect(i.products.rows).toEqual([{ label: "Wool hat", count: 1 }]);
    expect(i.timing.sample).toBe(1);
  });

  it("names a country only when disputed orders went to more than one", () => {
    const one = buildInsights([row({ snapshot: snap() }), row({ snapshot: snap() })], NOW).places.action!;
    expect(one.text).not.toMatch(/Canada/);
    const two = buildInsights(
      [row({ snapshot: snap() }), row({ snapshot: snap() }), row({ snapshot: snap({ shippingAddress: { country: "France" } }) })],
      NOW,
    ).places.action!;
    expect(two.text).toMatch(/2 countries, most to Canada/);
    expect(two.href).toBe("/guides/fraudulent");
  });

  it("points the weakest reason at its guide's strongest evidence", () => {
    const rows = [
      row({ reason: "FRAUDULENT", status: "LOST" }),
      row({ reason: "FRAUDULENT", status: "LOST" }),
      row({ reason: "FRAUDULENT", status: "WON" }),
      row({ reason: "PRODUCT_NOT_RECEIVED", status: "WON" }),
    ];
    const a = buildInsights(rows, NOW).winRates.action!;
    expect(a.text).toMatch(/You win 33% of .* disputes/);
    expect(a.href).toBe("/guides/fraudulent");
  });
});

describe("the action for the top reason", () => {
  it("picks one action per top reason", () => {
    const top = (reason: string) =>
      buildInsights([row({ reason }), row({ reason }), row({ reason: "GENERAL" })], NOW).reasons.action!;
    expect(top("PRODUCT_NOT_RECEIVED").text).toMatch(/signature on delivery for orders over \$100\.00/);
    expect(top("PRODUCT_NOT_RECEIVED").href).toBe("/guides/product-not-received");
    expect(top("UNRECOGNIZED").text).toMatch(/statement descriptor in your Shopify Payments settings/);
    expect(top("UNRECOGNIZED").href).toBe("/guides/unrecognized-charge");
    expect(top("FRAUDULENT").text).toMatch(/AVS or CVV/);
    expect(top("SUBSCRIPTION_CANCELLED").text).toMatch(/before each renewal/);
  });

  it("links every reason to a guide that exists", () => {
    for (const reason of DISPUTE_REASONS) expect(guideHrefs, reason).toContain(reasonAction(reason).href);
  });

  it("rounds the signature threshold down to 50, at least 50", () => {
    expect(signatureThreshold([18000, 30000, 12000], "USD")).toBe("$150.00");
    expect(signatureThreshold([2000], "USD")).toBe("$50.00");
    expect(signatureThreshold([20000], "EUR")).toBe("€200.00");
  });
});

describe("previewInsights", () => {
  it("gives Free the top 3 reasons, counts only", () => {
    const rows = ["FRAUDULENT", "FRAUDULENT", "UNRECOGNIZED", "DUPLICATE", "GENERAL"].map((reason) => row({ reason }));
    const p = previewInsights(buildInsights(rows, NOW));
    expect(p.total).toBe(5);
    expect(p.reasons).toHaveLength(3);
    expect(p.reasons[0]).toEqual({ reason: "FRAUDULENT", label: expect.any(String), count: 2 });
    expect(Object.keys(p)).toEqual(["months", "total", "reasons"]);
  });
});
