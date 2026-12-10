// Draws a PacketModel (model.ts) as a PDF with pdf-lib. Standard fonts only:
// nothing is fetched or embedded, so the file stays small (tens of KB) and
// rendering needs no network. Standard fonts cover Latin-1 and common
// punctuation. Other Latin letters, Cyrillic and Greek are transliterated
// (Łódź -> Lodz, Иван -> Ivan); scripts with no Latin spelling (Chinese,
// Japanese, Arabic, emoji, ...) are drawn as "?". See docs/EVIDENCE_FILES.md.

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

// Letters NFKD can't take apart, and whole alphabets with a standard Latin
// spelling (simplified BGN/PCGN for Cyrillic, ELOT 743 for Greek).
const LATIN_EXTRA: Record<string, string> = {
  Ł: "L", ł: "l", Đ: "D", đ: "d", Ħ: "H", ħ: "h", ı: "i", Ŋ: "N", ŋ: "n", ĸ: "k", Ŀ: "L", ŀ: "l",
  Ŧ: "T", ŧ: "t", Ə: "E", ə: "e", ſ: "s", Ɨ: "I", ɨ: "i",
};
const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch",
  ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ї: "yi", є: "ye", ґ: "g",
  ў: "u", ђ: "dj", ј: "j", љ: "lj", њ: "nj", ћ: "c", џ: "dz", ѓ: "g", ќ: "k", ѕ: "dz",
};
const GREEK: Record<string, string> = {
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n",
  ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
};

/** Latin spelling of one letter, or null when there is none. Keeps the letter's case. */
export function transliterate(ch: string): string | null {
  if (LATIN_EXTRA[ch] !== undefined) return LATIN_EXTRA[ch];
  const lookup = (c: string) => CYRILLIC[c] ?? GREEK[c];
  // "й" and "ї" have their own spelling; other accented letters ("ά", "ѓ") use their base letter's.
  const lower = ch.toLowerCase();
  const stripped = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  const out = lookup(lower) ?? lookup(stripped);
  if (out === undefined) return null;
  return lower === ch || !out ? out : out[0].toUpperCase() + out.slice(1);
}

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
    // "Ł" → "L", "Иван" → "Ivan", "Αθήνα" → "Athina".
    const latin = transliterate(ch);
    if (latin !== null && [...latin].every((c) => supported.has(c.codePointAt(0)!))) {
      out += latin;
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

/**
 * One piece of text as it was laid out, for tests that check pagination
 * (headings kept with their text, table headers repeated). `page` is 0-based;
 * `y` is the top of the line in PDF points.
 */
export interface DrawEvent {
  page: number;
  y: number;
  role: "heading" | "subheading" | "text" | "th" | "td";
  text: string;
  /** Printed lines: 1, or for a table band the lines of the row drawn on this page. */
  lines: number;
}

export interface RenderOptions {
  onDraw?: (event: DrawEvent) => void;
}

/** Lines of a block that must land on the same page as the heading above it. */
const KEEP_WITH_HEADING = 3;

class Writer {
  page!: PDFPage;
  pageIndex = -1;
  y = 0;
  readonly width: number;
  readonly height: number;

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: Fonts,
    readonly size: [number, number],
    readonly onDraw?: (event: DrawEvent) => void,
  ) {
    [this.width, this.height] = size;
    this.newPage();
  }

  trace(role: DrawEvent["role"], text: string, lines = 1) {
    this.onDraw?.({ page: this.pageIndex, y: this.y, role, text, lines });
  }

  get contentWidth() {
    return this.width - MARGIN_X * 2;
  }

  newPage() {
    this.page = this.doc.addPage(this.size);
    this.pageIndex++;
    this.y = this.height - MARGIN_TOP;
  }

  /** Points left above the bottom margin on this page. */
  get room() {
    return this.y - MARGIN_BOTTOM;
  }

  /** Starts a new page unless `h` points still fit. */
  ensure(h: number) {
    if (this.y - h < MARGIN_BOTTOM) this.newPage();
  }

  line(
    text: string,
    opts: { x?: number; size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; role?: DrawEvent["role"] } = {},
  ) {
    const size = opts.size ?? BODY;
    this.trace(opts.role ?? "text", text);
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

/** Height a section heading takes, from the gap above it to the first line under it. */
const HEADING_H = 6 + 13 + 5 + 8;
/** Same for a subheading. */
const SUBHEADING_H = 4 + 10.5 * LEADING + 2;

/**
 * Height of the first KEEP_WITH_HEADING lines of `rest[0]` as it will be drawn,
 * so a heading only goes on this page when that much of its content fits too.
 * Blocks that keep themselves together (a short facts block) count whole.
 */
function leadHeight(w: Writer, rest: PacketBlock[]): number {
  const block = rest[0];
  if (!block) return 0;
  const lh = BODY * LEADING;
  switch (block.kind) {
    case "paragraph":
      return Math.min(KEEP_WITH_HEADING, Math.max(1, wrapText(block.text, w.fonts.regular, BODY, w.contentWidth).length)) * lh;
    case "subheading":
      return SUBHEADING_H + Math.max(leadHeight(w, rest.slice(1)), 2 * lh);
    case "list": {
      let lines = 0;
      for (const item of block.items) {
        lines += wrapText(item, w.fonts.regular, BODY, w.contentWidth - 14).length;
        if (lines >= KEEP_WITH_HEADING) break;
      }
      return Math.min(KEEP_WITH_HEADING, Math.max(1, lines)) * lh;
    }
    case "facts": {
      const plan = factsPlan(w, block.rows, FACTS_LABEL_WIDTH);
      if (plan.keepTogether) return plan.total;
      let h = 0;
      let lines = 0;
      for (const r of plan.rows) {
        // facts() moves a row to the next page unless its first 4 lines fit.
        h += Math.min(r.n, 4) * lh + 2;
        lines += r.n;
        if (lines >= KEEP_WITH_HEADING) break;
      }
      return h;
    }
    case "table": {
      const t = tablePlan(w, block);
      let h = t.header.h;
      let lines = 0;
      for (const cells of block.rows) {
        const row = t.measure(cells, false);
        // A tall row splits once KEEP_WITH_HEADING of its lines fit; a short one moves whole.
        const take = Math.min(row.n, KEEP_WITH_HEADING);
        h += take * t.lh + t.pad * 2;
        lines += take;
        if (lines >= KEEP_WITH_HEADING) break;
      }
      return h;
    }
  }
}

function sectionHeading(w: Writer, title: string, rest: PacketBlock[]) {
  w.ensure(HEADING_H + leadHeight(w, rest)); // never strand a heading at the bottom of a page
  w.gap(6);
  w.line(toDrawable(title, w.fonts.bold), { size: 13, bold: true, role: "heading" });
  w.gap(13 + 5);
  w.rule(INK, 1);
  w.gap(8);
}

function subheading(w: Writer, text: string, rest: PacketBlock[] = []) {
  w.ensure(SUBHEADING_H + Math.max(leadHeight(w, rest), 2 * BODY * LEADING));
  w.gap(4);
  w.line(toDrawable(text, w.fonts.bold), { size: 10.5, bold: true, role: "subheading" });
  w.gap(10.5 * LEADING + 2);
}

const FACTS_LABEL_WIDTH = 150;

function factsPlan(w: Writer, rows: Array<{ label: string; value: string }>, labelWidth: number) {
  const lh = BODY * LEADING;
  const valueWidth = w.contentWidth - labelWidth;
  const wrapped = rows.map((row) => {
    const labelLines = wrapText(row.label, w.fonts.bold, SMALL + 0.5, labelWidth - 10);
    const valueLines = wrapText(row.value, w.fonts.regular, BODY, valueWidth);
    return { labelLines, valueLines, n: Math.max(labelLines.length, valueLines.length) };
  });
  const total = wrapped.reduce((sum, r) => sum + r.n * lh + 2, 0);
  // A short block of facts stays together on one page.
  return { rows: wrapped, total, keepTogether: total <= 14 * lh };
}

function facts(w: Writer, rows: Array<{ label: string; value: string }>, labelWidth = FACTS_LABEL_WIDTH) {
  const lh = BODY * LEADING;
  const plan = factsPlan(w, rows, labelWidth);
  if (plan.keepTogether) w.ensure(plan.total);
  for (const { labelLines, valueLines, n } of plan.rows) {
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

function tablePlan(w: Writer, block: Extract<PacketBlock, { kind: "table" }>) {
  const size = SMALL;
  const lh = size * LEADING;
  const pad = 4;
  const total = block.columns.reduce((s, c) => s + c.width, 0) || 1;
  const widths = block.columns.map((c) => (c.width / total) * w.contentWidth);
  const xs = widths.map((_, i) => MARGIN_X + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const measure = (cells: string[], header: boolean) => {
    const font = header ? w.fonts.bold : w.fonts.regular;
    const wrapped = block.columns.map((_, i) => wrapText(cells[i] ?? "", font, size, widths[i] - pad * 2));
    const n = Math.max(1, ...wrapped.map((l) => l.length));
    return { wrapped, n, h: n * lh + pad * 2, font, header };
  };
  return { size, lh, pad, widths, xs, measure, header: measure(block.columns.map((c) => c.title), true) };
}

type TableRow = ReturnType<ReturnType<typeof tablePlan>["measure"]>;

function table(w: Writer, block: Extract<PacketBlock, { kind: "table" }>) {
  const t = tablePlan(w, block);
  const { size, lh, pad, widths, xs } = t;

  /** Draws lines [from, to) of a row as one band of the table. */
  const paint = (row: TableRow, from = 0, to = row.n) => {
    const h = (to - from) * lh + pad * 2;
    if (row.header) {
      w.page.drawRectangle({ x: MARGIN_X, y: w.y - h, width: w.contentWidth, height: h, color: SHADE });
    }
    w.trace(row.header ? "th" : "td", row.wrapped.map((l) => l.slice(from, to).join(" ")).join(" | "), to - from);
    row.wrapped.forEach((lines, i) => {
      const right = block.columns[i].align === "right";
      lines.slice(from, to).forEach((l, j) => {
        const tw = row.font.widthOfTextAtSize(l, size);
        const x = right ? xs[i] + widths[i] - pad - tw : xs[i] + pad;
        w.page.drawText(l, { x, y: w.y - pad - (j + 1) * lh + (lh - size) / 2, size, font: row.font, color: row.header ? MUTED : INK });
      });
    });
    w.y -= h;
    w.rule(RULE, 0.5);
  };
  /** New page with the column titles on top, so every page of the table reads on its own. */
  const continueOnNewPage = () => {
    w.newPage();
    paint(t.header);
  };
  /** How many lines of a row fit above the bottom margin. */
  const linesThatFit = () => Math.floor((w.room - pad * 2) / lh);

  w.ensure(t.header.h + lh * 2 + pad * 2);
  paint(t.header);
  for (const cells of block.rows) {
    const row = t.measure(cells, false);
    if (row.h <= w.room) {
      paint(row);
      continue;
    }
    // Short rows move whole to the next page. A tall row (a long scan
    // message, a policy pasted into a cell) is split instead of running off
    // the page: as many lines as fit, the rest under a repeated header.
    if (row.n <= KEEP_WITH_HEADING || linesThatFit() < KEEP_WITH_HEADING) continueOnNewPage();
    let from = 0;
    while (from < row.n) {
      const fit = Math.max(1, linesThatFit());
      const to = Math.min(row.n, from + fit);
      paint(row, from, to);
      from = to;
      if (from < row.n) continueOnNewPage();
    }
  }
  w.gap(10);
}

function blocks(w: Writer, list_: PacketBlock[]) {
  list_.forEach((b, i) => {
    switch (b.kind) {
      case "paragraph":
        w.paragraph(b.text);
        w.gap(4);
        break;
      case "subheading":
        subheading(w, b.text, list_.slice(i + 1));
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
  });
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
    subheading(w, "Summary", [{ kind: "paragraph", text: c.summary }]);
    w.paragraph(c.summary);
    w.gap(6);
  }
  if (c.highlights.length) {
    subheading(w, "Key evidence in this packet", [{ kind: "list", items: c.highlights }]);
    list(w, c.highlights);
  }
  if (c.contents.length) {
    subheading(w, "Contents", [{ kind: "list", items: c.contents }]);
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

export async function renderPacketPdf(model: PacketModel, opts: RenderOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const size = model.pageSize === "A4" ? PageSizes.A4 : PageSizes.Letter;
  const w = new Writer(doc, fonts, [size[0], size[1]], opts.onDraw);

  cover(w, model);
  for (const section of model.sections) {
    // The exhibits start on the page after the cover and flow on from there.
    if (section === model.sections[0]) w.newPage();
    sectionHeading(w, section.title, section.blocks);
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
