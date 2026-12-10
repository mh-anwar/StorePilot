// The evidence packet PDF: valid, paged, small, and safe with any text.
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { assess } from "../../app/lib/disputes/evidence";
import { draftFromTemplate } from "../../app/lib/disputes/draft/template";
import { buildPacket } from "../../app/lib/disputes/packet/model";
import { MAX_PACKET_BYTES, renderPacketPdf, toDrawable, wrapText } from "../../app/lib/disputes/packet/render.server";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";

const now = new Date("2026-07-15T00:00:00Z");

function model(overrides: Parameters<typeof makeSnapshot>[0] = {}, notes: string | null = null) {
  const d = makeDispute();
  const s = makeSnapshot(overrides);
  const assessment = assess(d, s, { now, merchantNotes: notes });
  const draft = draftFromTemplate({ dispute: d, snapshot: s, assessment, shopName: "Juniper Trail", merchantNotes: notes });
  return buildPacket({ dispute: d, snapshot: s, assessment, draft, merchantNotes: notes, storeName: "Juniper Trail", redactedAt: null, now });
}

async function pdfText(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("latin1");
}

// Rendering takes well under a second, but a loaded CI box can be slow.
describe("renderPacketPdf", { timeout: 30_000 }, () => {
  it("produces a valid PDF with numbered pages under the size limit", async () => {
    const bytes = await renderPacketPdf(model());
    expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(bytes.byteLength).toBeLessThan(MAX_PACKET_BYTES);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1); // cover + exhibits
    expect(doc.getTitle()).toBe("Evidence for order #1001");
    // Letter size for a USD dispute.
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(await pdfText(bytes)).not.toMatch(/https?:\/\/(?!www\.ups\.com)/); // no external resources referenced
  });

  it("uses A4 outside North America", async () => {
    const d = makeDispute({ currencyCode: "EUR" });
    const s = makeSnapshot({ currencyCode: "EUR" });
    const m = buildPacket({ dispute: d, snapshot: s, assessment: null, draft: null, merchantNotes: null, storeName: "Shop", redactedAt: null, now });
    const doc = await PDFDocument.load(await renderPacketPdf(m));
    expect(doc.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
  });

  it("handles a huge pack, odd characters and long words without breaking the size limit", async () => {
    const events = Array.from({ length: 200 }, (_, i) => ({
      status: i === 199 ? "DELIVERED" : "IN_TRANSIT",
      happenedAt: new Date(Date.UTC(2026, 6, 2, i)).toISOString(),
      message: `Scan ${i} — arrived at facility 東京 🚚 ${"x".repeat(90)}`,
      location: "Zürich, ZH, CH",
    }));
    const m = model(
      {
        lineItems: Array.from({ length: 150 }, (_, i) => ({
          title: `Ελληνικά item ${i} with a very long name that keeps going ${"long".repeat(30)}`,
          variantTitle: "Größe M",
          sku: `SKU-${i}`,
          quantity: 2,
          unitPriceCents: 1999,
          requiresShipping: true,
        })),
        fulfillments: [{ ...makeSnapshot().fulfillments[0], events, trackingUrl: `https://www.ups.com/track?n=${"9".repeat(300)}` }],
        policies: { refund: "Refunds within 30 days. ".repeat(2000), shipping: "Ships fast. ".repeat(1000), terms: null },
      },
      "Customer said “thanks” → ok 😀\n".repeat(200),
    );
    const bytes = await renderPacketPdf(m);
    expect(bytes.byteLength).toBeLessThan(MAX_PACKET_BYTES);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(3);
    expect(doc.getPageCount()).toBeLessThan(60);
  });
});

describe("text helpers", () => {
  it("keeps Latin-1 and swaps what standard fonts can't draw", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    expect(toDrawable("Café – “quoted” … 12 × 3 · ok", font)).toBe("Café – “quoted” … 12 × 3 · ok");
    expect(toDrawable("a → b ≥ c", font)).toBe("a -> b >= c");
    expect(toDrawable("Łódź", font)).toBe("Lódz"); // ó is Latin-1; Ł has no decomposition, so it is spelled out
    expect(toDrawable("東京 😀", font)).toBe("?? ?");
    expect(() => font.encodeText(toDrawable("any ✓ text 東", font))).not.toThrow();
  });

  it("spells Cyrillic, Greek and other Latin letters in Latin instead of ?", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    expect(toDrawable("Иван Щукин, Москва", font)).toBe("Ivan Shchukin, Moskva");
    expect(toDrawable("Йошкар-Ола, ул. Ленина", font)).toBe("Yoshkar-Ola, ul. Lenina");
    expect(toDrawable("Αθήνα, Ψυχή", font)).toBe("Athina, Psychi");
    expect(toDrawable("Đorđe Łukasz, İstanbul ığdır", font)).toBe("Dorde Lukasz, Istanbul igdir");
    // No Latin spelling: still "?", never a crash.
    expect(toDrawable("東京 مرحبا 😀", font)).toBe("?? ????? ?");
    expect(() => font.encodeText(toDrawable("Щ ψ ł 東", font))).not.toThrow();
  });

  it("wraps to the width and hard-breaks long words", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const lines = wrapText(`short words then ${"a".repeat(400)}\nsecond paragraph`, font, 10, 200);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 10)).toBeLessThanOrEqual(200);
    expect(lines.join("").replace(/ /g, "")).toBe(`shortwordsthen${"a".repeat(400)}secondparagraph`);
  });
});
