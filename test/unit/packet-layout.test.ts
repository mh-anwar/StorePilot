// Pagination of the evidence packet: a heading never sits alone at the bottom
// of a page, and a table that breaks across pages repeats its column titles.
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { PacketBlock, PacketModel, PacketSection } from "../../app/lib/disputes/packet/model";
import { renderPacketPdf, type DrawEvent } from "../../app/lib/disputes/packet/render.server";

function packet(sections: Array<Omit<PacketSection, "id">>): PacketModel {
  return {
    title: "Evidence for order #1001",
    filename: "evidence-1001.pdf",
    storeName: "Juniper Trail",
    orderName: "#1001",
    pageSize: "LETTER",
    cover: { heading: "Order #1001", facts: [], summary: null, highlights: [], contents: [] },
    sections: sections.map((s) => ({ id: "receipt", ...s })),
    footer: "Prepared by Juniper Trail",
    generatedAt: "2026-07-15T00:00:00.000Z",
  };
}

async function layout(model: PacketModel) {
  const events: DrawEvent[] = [];
  const bytes = await renderPacketPdf(model, { onDraw: (e) => events.push(e) });
  return { events, pages: (await PDFDocument.load(bytes)).getPageCount() };
}

/**
 * The first `n` printed lines of content after event `i` (before the next
 * heading). Label and value of a fact share a line; a table row counts its
 * lines; column titles and subheadings don't count as content.
 */
function contentAfter(events: DrawEvent[], i: number, n = 3) {
  const out: DrawEvent[] = [];
  let count = 0;
  for (let j = i + 1; j < events.length && events[j].role !== "heading" && count < n; j++) {
    const e = events[j];
    if (e.role === "subheading" || e.role === "th") continue;
    const last = out[out.length - 1];
    if (last && last.page === e.page && last.y === e.y) continue;
    out.push(e);
    count += e.lines;
  }
  return out;
}

const lines = (n: number, word = "Line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");

const table = (rows: string[][]): PacketBlock => ({
  kind: "table",
  columns: [
    { title: "When", width: 2 },
    { title: "What happened", width: 5 },
    { title: "Where", width: 2, align: "right" },
  ],
  rows,
});

// Each target section starts with a different kind of block.
const TARGETS: Array<[string, PacketBlock[]]> = [
  ["paragraph", [{ kind: "paragraph", text: lines(6, "Body") }]],
  ["table", [table(Array.from({ length: 8 }, (_, i) => ["Jul 2", `Scan ${i}`, "Denver"]))]],
  ["tall table row", [table([["Jul 2", lines(12, "Note"), "Denver"], ["Jul 3", "Delivered", "Denver"]])]],
  ["long facts", [{ kind: "facts", rows: Array.from({ length: 20 }, (_, i) => ({ label: `Fact ${i}`, value: `Value ${i}` })) }]],
  ["short facts", [{ kind: "facts", rows: Array.from({ length: 8 }, (_, i) => ({ label: `Fact ${i}`, value: `Value ${i}` })) }]],
  ["subheading + list", [{ kind: "subheading", text: "Policy" }, { kind: "list", items: ["One", "Two", "Three", "Four"] }]],
  ["one line", [{ kind: "paragraph", text: "Only line" }]],
];

describe("section headings", { timeout: 60_000 }, () => {
  for (const [name, blocks] of TARGETS) {
    it(`keeps a heading with the first lines of a ${name}, wherever the page breaks`, async () => {
      // Grow the section above one line at a time so the heading lands at
      // every position near the bottom of the page.
      for (let filler = 30; filler <= 62; filler++) {
        const { events } = await layout(
          packet([
            { title: "Filler", blocks: [{ kind: "paragraph", text: lines(filler) }] },
            { title: `Target ${name}`, blocks },
          ]),
        );
        const at = events.findIndex((e) => e.role === "heading" && e.text.startsWith("Target"));
        const heading = events[at];
        const following = contentAfter(events, at);
        expect(following.length, `filler ${filler}`).toBeGreaterThan(0);
        for (const e of following) {
          expect(e.page, `filler ${filler}: "${e.text}" left its heading`).toBe(heading.page);
        }
      }
    });
  }
});

describe("tables across pages", { timeout: 30_000 }, () => {
  it("repeats the header row on every page the table reaches", async () => {
    const rows = Array.from({ length: 150 }, (_, i) => [`Jul ${(i % 28) + 1}`, `Scan ${i} at the facility`, "Denver, CO"]);
    const { events, pages } = await layout(packet([{ title: "Tracking", blocks: [table(rows)] }]));
    expect(pages).toBeGreaterThan(3);
    const tableEvents = events.filter((e) => e.role === "th" || e.role === "td");
    const byPage = new Map<number, DrawEvent[]>();
    for (const e of tableEvents) byPage.set(e.page, [...(byPage.get(e.page) ?? []), e]);
    expect(byPage.size).toBeGreaterThan(3);
    for (const [page, list] of byPage) {
      expect(list[0].role, `page ${page + 1}`).toBe("th");
      expect(list[0].text).toBe("When | What happened | Where");
      expect(list.filter((e) => e.role === "th")).toHaveLength(1);
    }
    // Every row is drawn once, in order.
    const drawn = tableEvents.filter((e) => e.role === "td").map((e) => e.text.split(" | ")[1]);
    expect(drawn).toEqual(rows.map((r) => r[1]));
  });

  it("splits a row taller than a page instead of drawing it off the page", async () => {
    const tall = lines(160, "Policy line");
    const { events } = await layout(packet([{ title: "Policies", blocks: [table([["Refunds", tall, "-"], ["Shipping", "Ships fast", "-"]])] }]));
    const parts = events.filter((e) => e.role === "td" && e.text.includes("Policy line"));
    expect(parts.length).toBeGreaterThan(1);
    // All 160 lines are there, split across pages, each page under a header.
    const all = parts.flatMap((p) => p.text.split(" | ")[1].split(/(?=Policy line)/).map((s) => s.trim()).filter(Boolean));
    expect(all).toHaveLength(160);
    for (const part of parts) {
      const first = events.find((e) => e.page === part.page && (e.role === "th" || e.role === "td"));
      expect(first?.role).toBe("th");
    }
    // Nothing is drawn below the bottom margin (64pt): the lowest row top
    // leaves room for at least one line.
    for (const e of events) expect(e.y).toBeGreaterThan(64);
  });
});
