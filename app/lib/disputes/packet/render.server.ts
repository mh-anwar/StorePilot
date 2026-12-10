// Draws a PacketModel (model.ts) as a PDF with pdf-lib. Standard fonts only:
// nothing is fetched or embedded, so the file stays small (tens of KB) and
// rendering needs no network. Standard fonts cover Latin-1 and common
// punctuation; any other character is transliterated when it can be, else
// drawn as "?".

import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { PacketBlock, PacketModel } from "./model";

/** Refuse to hand back anything bigger; Shopify's file limits are small. */
export const MAX_PACKET_BYTES = 2 * 1024 * 1024;

const MARGIN_X = 56;
const MARGIN_TOP = 64;
const MARGIN_BOTTOM = 64;

const INK = rgb(0.11, 0.12, 0.14);
const MUTED = rgb(0.38, 0.4, 0.44);
const RULE = rgb(0.82, 0.83, 0.85);
const SHADE = rgb(0.95, 0.96, 0.97);

const BODY = 10;
const SMALL = 8.5;
const LEADING = 1.35;

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

// --- text cleanup ------------------------------------------------------------

const REPLACEMENTS: Record<string, string> = {
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  "→": "->",
  "←": "<-",
  "≤": "<=",
  "≥": ">=",
  "−": "-",
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "′": "'",
  "″": '"',
  "✓": "v",
  "✔": "v",
};

/** Makes text drawable with a standard font: unsupported characters become close ASCII or "?". */
export function toDrawable(text: string, font: PDFFont): string {
  const supported = charsetOf(font);
  let out = "";
  for (const ch of text.replace(/\t/g, "    ")) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x20) continue; // control characters (newlines are handled by the caller)
    if (supported.has(cp)) {
      out += ch;
      continue;
    }
    if (REPLACEMENTS[ch]) {
      out += REPLACEMENTS[ch];
      continue;
    }
    // "ő" → "o", "ﬁ" → "fi": decompose and keep what the font has.
    const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    if (base && [...base].every((c) => supported.has(c.codePointAt(0)!))) {
      out += base;
      continue;
    }
    out += "?";
  }
  return out;
}

const charsets = new WeakMap<PDFFont, Set<number>>();
function charsetOf(font: PDFFont): Set<number> {
  let set = charsets.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charsets.set(font, set);
  }
  return set;
}

/** Splits text into lines no wider than `width`, breaking long words when it must. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const words = toDrawable(raw, font).split(/ +/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      // A word wider than the column (URL, tracking number): hard-break it.
      while (font.widthOfTextAtSize(word, size) > width) {
        // Longest prefix that fits (at least one character, so this always ends).
        let lo = 1;
        let hi = word.length - 1;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (font.widthOfTextAtSize(word.slice(0, mid), size) <= width) lo = mid;
          else hi = mid - 1;
        }
        const cut = lo;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

// --- layout ------------------------------------------------------------------

class Writer {
  page!: PDFPage;
  y = 0;
  readonly width: number;
  readonly height: number;

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: Fonts,
    readonly size: [number, number],
  ) {
    [this.width, this.height] = size;
    this.newPage();
  }

  get contentWidth() {
    return this.width - MARGIN_X * 2;
  }

  newPage() {
    this.page = this.doc.addPage(this.size);
    this.y = this.height - MARGIN_TOP;
  }

  /** Starts a new page unless `h` points still fit. */
  ensure(h: number) {
    if (this.y - h < MARGIN_BOTTOM) this.newPage();
  }

  line(text: string, opts: { x?: number; size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) {
    const size = opts.size ?? BODY;
    this.page.drawText(text, {
      x: opts.x ?? MARGIN_X,
      y: this.y - size,
      size,
      font: opts.bold ? this.fonts.bold : this.fonts.regular,
      color: opts.color ?? INK,
    });
  }

  /** Wrapped paragraph; breaks across pages line by line. */
  paragraph(text: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; indent?: number } = {}) {
    const size = opts.size ?? BODY;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const indent = opts.indent ?? 0;
    const lh = size * LEADING;
    for (const l of wrapText(text, font, size, this.contentWidth - indent)) {
      this.ensure(lh);
      if (l) this.line(l, { ...opts, x: MARGIN_X + indent });
      this.y -= lh;
    }
  }

  gap(h: number) {
    this.y -= h;
  }

  rule(color = RULE, thickness = 0.75) {
    this.page.drawLine({
      start: { x: MARGIN_X, y: this.y },
      end: { x: this.width - MARGIN_X, y: this.y },
      thickness,
      color,
    });
  }
}

function sectionHeading(w: Writer, title: string) {
  w.ensure(18 + 3 * BODY * LEADING); // never strand a heading at the bottom of a page
  w.gap(6);
  w.line(toDrawable(title, w.fonts.bold), { size: 13, bold: true });
  w.gap(13 + 5);
  w.rule(INK, 1);
  w.gap(8);
}

function subheading(w: Writer, text: string) {
  w.ensure(14 + 2 * BODY * LEADING);
  w.gap(4);
  w.line(toDrawable(text, w.fonts.bold), { size: 10.5, bold: true });
  w.gap(10.5 * LEADING + 2);
}

function facts(w: Writer, rows: Array<{ label: string; value: string }>, labelWidth = 150) {
  const lh = BODY * LEADING;
  const valueWidth = w.contentWidth - labelWidth;
  const wrapped = rows.map((row) => {
    const labelLines = wrapText(row.label, w.fonts.bold, SMALL + 0.5, labelWidth - 10);
    const valueLines = wrapText(row.value, w.fonts.regular, BODY, valueWidth);
    return { labelLines, valueLines, n: Math.max(labelLines.length, valueLines.length) };
  });
  // A short block of facts stays together on one page.
  const total = wrapped.reduce((sum, r) => sum + r.n * lh + 2, 0);
  if (total <= 14 * lh) w.ensure(total);
  for (const { labelLines, valueLines, n } of wrapped) {
    // Short rows stay on one page; long values flow on.
    w.ensure(Math.min(n, 4) * lh);
    for (let i = 0; i < n; i++) {
      w.ensure(lh);
      if (labelLines[i]) w.line(labelLines[i], { size: SMALL + 0.5, bold: true, color: MUTED });
      if (valueLines[i]) w.line(valueLines[i], { x: MARGIN_X + labelWidth });
      w.y -= lh;
    }
    w.gap(2);
  }
  w.gap(4);
}

function list(w: Writer, items: string[], numbered = false) {
  items.forEach((item, n) => {
    const lines = wrapText(item, w.fonts.regular, BODY, w.contentWidth - 14);
    lines.forEach((l, i) => {
      w.ensure(BODY * LEADING);
      if (i === 0) w.line(numbered ? `${n + 1}.` : "•", { x: MARGIN_X + 2 });
      w.line(l, { x: MARGIN_X + 14 });
      w.y -= BODY * LEADING;
    });
  });
  w.gap(4);
}

function table(w: Writer, block: Extract<PacketBlock, { kind: "table" }>) {
  const size = SMALL;
  const lh = size * LEADING;
  const pad = 4;
  const total = block.columns.reduce((s, c) => s + c.width, 0) || 1;
  const widths = block.columns.map((c) => (c.width / total) * w.contentWidth);
  const xs = widths.map((_, i) => MARGIN_X + widths.slice(0, i).reduce((a, b) => a + b, 0));

  const drawRow = (cells: string[], header: boolean) => {
    const font = header ? w.fonts.bold : w.fonts.regular;
    const wrapped = cells.map((c, i) => wrapText(c ?? "", font, size, widths[i] - pad * 2));
    const n = Math.max(1, ...wrapped.map((l) => l.length));
    const h = n * lh + pad * 2;
    return { wrapped, h, font };
  };

  const header = drawRow(block.columns.map((c) => c.title), true);
  const paint = (row: ReturnType<typeof drawRow>, isHeader: boolean) => {
    if (isHeader) {
      w.page.drawRectangle({ x: MARGIN_X, y: w.y - row.h, width: w.contentWidth, height: row.h, color: SHADE });
    }
    row.wrapped.forEach((lines, i) => {
      const right = block.columns[i].align === "right";
      lines.forEach((l, j) => {
        const tw = row.font.widthOfTextAtSize(l, size);
        const x = right ? xs[i] + widths[i] - pad - tw : xs[i] + pad;
        w.page.drawText(l, { x, y: w.y - pad - (j + 1) * lh + (lh - size) / 2, size, font: row.font, color: isHeader ? MUTED : INK });
      });
    });
    w.y -= row.h;
    w.rule(RULE, 0.5);
  };

  w.ensure(header.h + lh * 2 + pad * 2);
  paint(header, true);
  for (const cells of block.rows) {
    const row = drawRow(cells, false);
    if (w.y - row.h < MARGIN_BOTTOM) {
      w.newPage();
      paint(header, true); // repeat the header on the new page
    }
    paint(row, false);
  }
  w.gap(10);
}

function blocks(w: Writer, list_: PacketBlock[]) {
  for (const b of list_) {
    switch (b.kind) {
      case "paragraph":
        w.paragraph(b.text);
        w.gap(4);
        break;
      case "subheading":
        subheading(w, b.text);
        break;
      case "facts":
        facts(w, b.rows);
        break;
      case "list":
        list(w, b.items);
        break;
      case "table":
        table(w, b);
        break;
    }
  }
}

function cover(w: Writer, model: PacketModel) {
  const { cover: c } = model;
  w.line(toDrawable(model.storeName, w.fonts.bold), { size: 11, bold: true, color: MUTED });
  w.gap(11 * LEADING + 10);
  w.paragraph(c.heading, { size: 22, bold: true });
  w.gap(2);
  w.paragraph(model.title, { size: 13, color: MUTED });
  w.gap(10);
  w.rule(INK, 1.25);
  w.gap(14);
  facts(w, c.facts, 140);

  if (c.summary) {
    w.gap(6);
    subheading(w, "Summary");
    w.paragraph(c.summary);
    w.gap(6);
  }
  if (c.highlights.length) {
    subheading(w, "Key evidence in this packet");
    list(w, c.highlights);
  }
  if (c.contents.length) {
    subheading(w, "Contents");
    list(w, c.contents, true);
  }
}

function decorate(doc: PDFDocument, fonts: Fonts, model: PacketModel) {
  const pages = doc.getPages();
  const footer = toDrawable(model.footer, fonts.regular);
  const header = toDrawable(`${model.storeName} · ${model.title}`, fonts.regular);
  pages.forEach((page, i) => {
    const { width } = page.getSize();
    const label = `Page ${i + 1} of ${pages.length}`;
    const lw = fonts.regular.widthOfTextAtSize(label, SMALL);
    const room = width - MARGIN_X * 2 - lw - 16;
    page.drawLine({ start: { x: MARGIN_X, y: MARGIN_BOTTOM - 20 }, end: { x: width - MARGIN_X, y: MARGIN_BOTTOM - 20 }, thickness: 0.5, color: RULE });
    page.drawText(fit(footer, fonts.regular, SMALL, room), { x: MARGIN_X, y: MARGIN_BOTTOM - 34, size: SMALL, font: fonts.regular, color: MUTED });
    page.drawText(label, { x: width - MARGIN_X - lw, y: MARGIN_BOTTOM - 34, size: SMALL, font: fonts.regular, color: MUTED });
    if (i > 0) {
      const h = page.getSize().height;
      page.drawText(fit(header, fonts.regular, SMALL, width - MARGIN_X * 2), { x: MARGIN_X, y: h - MARGIN_TOP + 22, size: SMALL, font: fonts.regular, color: MUTED });
    }
  });
}

/** Cuts text to `width` with an ellipsis. */
function fit(text: string, font: PDFFont, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

export async function renderPacketPdf(model: PacketModel): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const size = model.pageSize === "A4" ? PageSizes.A4 : PageSizes.Letter;
  const w = new Writer(doc, fonts, [size[0], size[1]]);

  cover(w, model);
  for (const section of model.sections) {
    // The exhibits start on the page after the cover and flow on from there.
    if (section === model.sections[0]) w.newPage();
    sectionHeading(w, section.title);
    blocks(w, section.blocks);
    w.gap(10);
  }
  decorate(doc, fonts, model);

  const when = new Date(model.generatedAt);
  doc.setTitle(toDrawable(model.title, fonts.regular));
  doc.setAuthor(toDrawable(model.storeName, fonts.regular));
  doc.setSubject("Evidence for a payment dispute");
  doc.setCreator("StorePilot");
  doc.setProducer("StorePilot");
  doc.setCreationDate(when);
  doc.setModificationDate(when);

  const bytes = await doc.save();
  if (bytes.byteLength > MAX_PACKET_BYTES) {
    throw new Error(`The evidence packet came out at ${bytes.byteLength} bytes, over the ${MAX_PACKET_BYTES} limit.`);
  }
  return bytes;
}
