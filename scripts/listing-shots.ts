// The App Store listing screenshots: which screen each one shows, its file
// name and its caption. Pure data and helpers, so the capture script
// (scripts/listing-screenshots.ts) and its unit test (test/unit/listing-shots.test.ts)
// share one list. Captions must match docs/APP_STORE_LISTING.md.

export const LISTING_DIR = "docs/screenshots/listing";

/** Shopify's desktop listing screenshots: 1600 x 900, captured at 1x. */
export const DESKTOP = { width: 1600, height: 900, deviceScaleFactor: 1 } as const;

/**
 * Optional mobile screenshots: a phone-width layout (450 CSS px) at 2x, so the
 * file is 900 x 1600 portrait. Check the size the listing form asks for
 * before uploading; change it here if Shopify's form says otherwise.
 */
export const MOBILE = { width: 450, height: 800, deviceScaleFactor: 2 } as const;

/** Longest caption we allow; short enough to read under a thumbnail. */
export const CAPTION_MAX = 70;

export type Variant = "desktop" | "mobile";

export type ListingScreen =
  /** The inbox: deadline banner, stat row, disputes table. */
  | { kind: "inbox" }
  /** A dispute's detail page, scrolled to the top (recommendation + checklist). */
  | { kind: "dispute"; orderName: string }
  /** A dispute with a draft, with the submit confirmation open. */
  | { kind: "submit-confirm"; orderName: string }
  /** Settings, scrolled to one section. */
  | { kind: "settings"; section: string };

export interface ListingShot {
  /** Position in the listing, 1-based. */
  n: number;
  slug: string;
  caption: string;
  screen: ListingScreen;
  /** Text that must be on screen before the shot is taken. */
  expect: string[];
}

// Demo fixture choices (app/lib/demo/fixtures.ts, seeded by demo.server.ts):
// - #1044 (dispute 902): $508 fraud claim, AVS and CVV match, delivered by UPS
//   to the billing address, repeat customer. Strong pack, "Fight", and it is
//   one of the two disputes the demo seeds with a draft, so it can also show
//   the submit confirmation without drafting anything first.
// - #1047 (dispute 903): $38 mug, AVS and CVV both failed, shipped to a
//   different state, still in transit. Thin evidence and under the demo
//   store's $40 minimum, so StorePilot says to accept it.
// - The inbox's warning banner comes from #1046 and #1044 (due in 1 and 2 days).
export const LISTING_SHOTS: readonly ListingShot[] = [
  {
    n: 1,
    slug: "inbox",
    caption: "Every dispute, sorted by deadline, with what's at stake.",
    screen: { kind: "inbox" },
    expect: ["due in the next 3 days", "Needs response"],
  },
  {
    n: 2,
    slug: "dispute",
    caption: "The evidence the bank looks for, already gathered.",
    screen: { kind: "dispute", orderName: "#1044" },
    expect: ["Recommendation", "What the bank will look for"],
  },
  {
    n: 3,
    slug: "accept-recommendation",
    caption: "Straight advice, including when not to fight.",
    screen: { kind: "dispute", orderName: "#1047" },
    expect: ["Evidence is thin"],
  },
  {
    n: 4,
    slug: "submit-confirm",
    caption: "You approve every response before it's sent.",
    screen: { kind: "submit-confirm", orderName: "#1044" },
    expect: ["Submit this response to the bank?"],
  },
  {
    n: 5,
    slug: "settings",
    caption: "Alerts before deadlines so nothing expires unanswered.",
    screen: { kind: "settings", section: "Emails" },
    expect: ["Email me about dispute deadlines"],
  },
];

/** `01-inbox.png` */
export function shotFileName(shot: Pick<ListingShot, "n" | "slug">): string {
  return `${String(shot.n).padStart(2, "0")}-${shot.slug}.png`;
}

/** `docs/screenshots/listing/01-inbox.png`, or `.../listing/mobile/01-inbox.png`. */
export function shotPath(shot: Pick<ListingShot, "n" | "slug">, variant: Variant = "desktop"): string {
  return variant === "mobile" ? `${LISTING_DIR}/mobile/${shotFileName(shot)}` : `${LISTING_DIR}/${shotFileName(shot)}`;
}

/** The pixel size the saved PNG must have. */
export function expectedSize(variant: Variant): { width: number; height: number } {
  const v = variant === "mobile" ? MOBILE : DESKTOP;
  return { width: v.width * v.deviceScaleFactor, height: v.height * v.deviceScaleFactor };
}

/** Adds `listing=1` (which hides the demo bar) to a demo path, keeping other params. */
export function listingUrl(base: string, path: string): string {
  const url = new URL(path, base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("listing", "1");
  return url.toString();
}

/** Width and height from a PNG's IHDR chunk, or null if it isn't a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
