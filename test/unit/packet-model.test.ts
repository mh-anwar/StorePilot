// The evidence packet model: what goes into the PDF, per reason, from the pack only.
import { describe, expect, it } from "vitest";
import { demoDisputes, demoOrderExtras, demoOrders, demoShop } from "../../app/lib/demo/fixtures";
import { assess } from "../../app/lib/disputes/evidence";
import { draftFromTemplate } from "../../app/lib/disputes/draft/template";
import { buildPacket, packetFilename, PacketUnavailableError, sectionOrder, type PacketInput, type PacketModel } from "../../app/lib/disputes/packet/model";
import { normalizeDispute, normalizeOrder, policiesFromShop } from "../../app/lib/shopify/normalize";
import type { OrderSnapshot, RemoteDispute } from "../../app/lib/disputes/types";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";

const now = new Date("2026-07-15T00:00:00Z");

function input(d: RemoteDispute, s: OrderSnapshot, extra: Partial<PacketInput> = {}): PacketInput {
  const assessment = assess(d, s, { now, merchantNotes: extra.merchantNotes });
  const draft = draftFromTemplate({ dispute: d, snapshot: s, assessment, shopName: "Juniper Trail", merchantNotes: extra.merchantNotes });
  return { dispute: d, snapshot: s, assessment, draft, merchantNotes: null, storeName: "Juniper Trail", redactedAt: null, now, ...extra };
}

/** Every string in the model, for "does X appear anywhere" checks. */
function allText(m: PacketModel): string {
  return JSON.stringify(m);
}

const ids = (m: PacketModel) => m.sections.map((s) => s.id);

describe("demo disputes, one per reason", () => {
  const orders = demoOrders(now);
  const extras = demoOrderExtras(now);
  const policies = policiesFromShop(demoShop());
  const packs = demoDisputes(now).map((raw) => {
    const d = normalizeDispute(raw);
    const s = normalizeOrder(orders[d.order!.id], policies, extras[d.order!.id]);
    return { d, s, m: buildPacket(input(d, s)) };
  });
  const byReason = (reason: string) => packs.find((p) => p.d.reason === reason)!;

  it.each(packs.map((p) => [p.d.reason, p.d.order!.name, p] as const))("%s %s: cover, receipt first, letter last", (_r, _n, p) => {
    expect(p.m.cover.facts.map((f) => f.label)).toEqual(expect.arrayContaining(["Store", "Order", "Disputed amount", "Reason", "Opened"]));
    expect(p.m.sections[0].id).toBe("receipt");
    expect(ids(p.m).at(-1)).toBe("letter");
    expect(p.m.cover.summary).toBeTruthy();
    expect(p.m.cover.contents).toEqual(p.m.sections.map((s) => s.title));
    expect(p.m.filename).toBe(`evidence-${p.d.order!.name.replace("#", "")}.pdf`);
    // Sections follow the reason's order and none is empty.
    const order = sectionOrder(p.d.reason);
    expect(ids(p.m)).toEqual(order.filter((id) => ids(p.m).includes(id)));
    for (const s of p.m.sections) expect(s.blocks.length).toBeGreaterThan(0);
    // No placeholder leaks.
    expect(allText(p.m)).not.toMatch(/undefined|NaN|Invalid Date|\[object Object\]|"null"/);
  });

  it("product not received leads with delivery and the shipping policy, with scan events", () => {
    const { m, s } = byReason("PRODUCT_NOT_RECEIVED");
    expect(ids(m).slice(0, 2)).toEqual(["receipt", "delivery"]);
    const delivery = m.sections.find((x) => x.id === "delivery")!;
    const events = s.fulfillments.flatMap((f) => f.events ?? []);
    expect(events.length).toBeGreaterThan(0);
    const table = delivery.blocks.find((b) => b.kind === "table");
    expect(table && table.kind === "table" && table.rows.length).toBe(events.length);
    expect(allText(m)).toContain("Portland, OR");
    const policies = m.sections.find((x) => x.id === "policies")!;
    expect(policies.blocks.filter((b) => b.kind === "subheading").map((b) => b.kind === "subheading" && b.text)[0]).toBe("Shipping policy");
    expect(m.cover.highlights.some((h) => h.startsWith("Delivery confirmation"))).toBe(true);
  });

  it("fraud leads with payment verification and quotes no store policy", () => {
    for (const p of packs.filter((x) => x.d.reason === "FRAUDULENT")) {
      expect(ids(p.m)[1]).toBe("payment");
      expect(ids(p.m)).not.toContain("policies");
      const payment = p.m.sections.find((x) => x.id === "payment")!;
      const text = JSON.stringify(payment);
      if (p.s.payment.avsResultCode) expect(text).toContain(`AVS code ${p.s.payment.avsResultCode}`);
      if (p.s.payment.browserIp) expect(text).toContain(p.s.payment.browserIp);
    }
  });

  it("credit not processed puts refunds and returns right after the receipt", () => {
    const { m } = byReason("CREDIT_NOT_PROCESSED");
    expect(ids(m).slice(0, 2)).toEqual(["receipt", "refunds"]);
  });

  it("subscription cancelled quotes the terms first", () => {
    const { m } = byReason("SUBSCRIPTION_CANCELLED");
    expect(ids(m)[1]).toBe("policies");
    const policies = m.sections.find((x) => x.id === "policies")!;
    const first = policies.blocks.find((b) => b.kind === "subheading");
    expect(first && first.kind === "subheading" && first.text).toBe("Terms of service");
  });

  it("an inquiry is called an inquiry", () => {
    const { m } = byReason("UNRECOGNIZED");
    expect(m.cover.heading).toBe("Response to a payment inquiry");
    expect(m.cover.facts.find((f) => f.label === "Type")?.value).toBe("Inquiry");
  });

  it("never lists Shopify's fraud analysis as evidence", () => {
    for (const p of packs) {
      expect(p.m.cover.highlights.join(" ")).not.toMatch(/fraud analysis/i);
      for (const f of p.s.risk?.facts ?? []) expect(allText(p.m)).not.toContain(f.description);
    }
  });
});

describe("only facts from the pack", () => {
  const internal = makeSnapshot({
    note: "SECRET-ORDER-NOTE",
    customAttributes: [{ key: "gift", value: "SECRET-ATTRIBUTE" }],
    refunds: [{ createdAt: "2026-07-08T12:00:00Z", amountCents: 500, note: "SECRET-REFUND-NOTE" }],
    risk: { recommendation: "INVESTIGATE", level: "MEDIUM", facts: [{ description: "SECRET-RISK-FACT", sentiment: "NEGATIVE" }] },
    timeline: [
      { createdAt: "2026-07-03T12:00:00Z", kind: "comment", message: "SECRET-STAFF-COMMENT", author: "staff@example.com" },
      { createdAt: "2026-07-03T12:00:00Z", kind: "event", message: "SECRET-TIMELINE-EVENT", author: null },
    ],
    tags: ["SECRET-TAG"],
  });

  it("leaves out the order note, attributes, refund notes, risk, timeline and tags", () => {
    const m = buildPacket(input(makeDispute({ reason: "FRAUDULENT" }), internal));
    expect(allText(m)).not.toMatch(/SECRET/);
    // The refund itself (date, amount) is a fact and stays.
    expect(allText(m)).toContain("$5.00");
  });

  it("carries the merchant's notes and the draft exactly as written", () => {
    const notes = "Emailed the customer on Jul 6.\n\nThey confirmed the parcel arrived.";
    const m = buildPacket(input(makeDispute(), makeSnapshot(), { merchantNotes: notes }));
    const comm = m.sections.find((s) => s.id === "communication")!;
    expect(comm.blocks.map((b) => b.kind === "paragraph" && b.text)).toEqual([
      "The merchant's record of contact with the customer:",
      "Emailed the customer on Jul 6.",
      "They confirmed the parcel arrived.",
    ]);
    const letter = m.sections.find((s) => s.id === "letter")!;
    const letterText = letter.blocks.map((b) => (b.kind === "paragraph" ? b.text : "")).join("\n\n");
    expect(letterText.replace(/\s+/g, " ")).toContain("Facts:");
  });

  it("every email, IP and tracking number in the packet is the pack's", () => {
    const s = makeSnapshot();
    const m = buildPacket(input(makeDispute(), s));
    const text = allText(m);
    const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
    for (const e of emails) expect([s.customer!.email]).toContain(e);
    const ips = text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
    for (const ip of ips) expect(ip).toBe(s.payment.browserIp);
    expect(text).toContain("1Z123456789");
  });
});

describe("empty sections are left out", () => {
  const bare = makeSnapshot({
    customer: null,
    billingAddress: null,
    shippingAddress: null,
    payment: { gateway: null, cardBrand: null, last4: null, avsResultCode: null, cvvResultCode: null, browserIp: null },
    fulfillments: [],
    refunds: [],
    policies: { refund: null, shipping: null, terms: null },
  });

  it("a bare pack with no draft and no notes is just the receipt", () => {
    const m = buildPacket({ ...input(makeDispute(), bare), draft: null, assessment: null });
    expect(ids(m)).toEqual(["receipt"]);
    expect(m.cover.summary).toBeNull();
    expect(m.cover.highlights).toEqual([]);
    const receipt = JSON.stringify(m.sections[0]);
    expect(receipt).not.toMatch(/Customer"|Billing address|Shipping address|Email on the order/);
  });

  it("a customer whose earlier order was disputed gets no history section", () => {
    const s = makeSnapshot({ customerHistory: { priorOrders: 3, priorGoodOrders: 2, priorDisputed: 1, priorRefunded: 0, firstOrderAt: "2025-02-01T00:00:00Z", sampled: 50 } });
    expect(ids(buildPacket(input(makeDispute(), s)))).not.toContain("history");
  });

  it("an empty draft adds no letter", () => {
    const m = buildPacket({ ...input(makeDispute(), makeSnapshot()), draft: { uncategorizedText: "  " } });
    expect(ids(m)).not.toContain("letter");
  });
});

describe("refusals", () => {
  it("refuses a redacted dispute", () => {
    expect(() => buildPacket(input(makeDispute(), makeSnapshot(), { redactedAt: "2026-07-10T00:00:00Z" }))).toThrow(PacketUnavailableError);
    try {
      buildPacket(input(makeDispute(), makeSnapshot(), { redactedAt: new Date() }));
    } catch (e) {
      expect((e as PacketUnavailableError).code).toBe("redacted");
    }
  });

  it("refuses when there is no pack", () => {
    expect(() => buildPacket({ ...input(makeDispute(), makeSnapshot()), snapshot: null })).toThrow(/evidence pack/);
  });
});

it("makes a safe file name from the order name", () => {
  expect(packetFilename("#1001", "x")).toBe("evidence-1001.pdf");
  expect(packetFilename('../"evil"\r\n.pdf', "x")).toBe("evidence-evil.pdf.pdf");
  expect(packetFilename(null, "123")).toBe("evidence-123.pdf");
});
