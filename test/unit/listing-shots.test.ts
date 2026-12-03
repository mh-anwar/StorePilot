// The App Store listing screenshots: the shot list is complete and consistent
// with docs/APP_STORE_LISTING.md, and the demo fixtures each shot relies on
// really show what its caption says.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assess } from "../../app/lib/disputes/evidence";
import { demoDisputes, demoOrders, demoShop } from "../../app/lib/demo/fixtures";
import { normalizeDispute, normalizeOrder, policiesFromShop } from "../../app/lib/shopify/normalize";
import {
  CAPTION_MAX,
  DESKTOP,
  expectedSize,
  LISTING_SHOTS,
  listingUrl,
  MOBILE,
  pngSize,
  shotFileName,
  shotPath,
} from "../../scripts/listing-shots";

const doc = readFileSync("docs/APP_STORE_LISTING.md", "utf8");

describe("listing shot list", () => {
  it("has five shots numbered 1 to 5 in order", () => {
    expect(LISTING_SHOTS.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it("names files 01-slug.png with unique slugs", () => {
    const files = LISTING_SHOTS.map(shotFileName);
    expect(files).toEqual([
      "01-inbox.png",
      "02-dispute.png",
      "03-accept-recommendation.png",
      "04-submit-confirm.png",
      "05-settings.png",
    ]);
    expect(new Set(files).size).toBe(files.length);
    for (const s of LISTING_SHOTS) expect(s.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it("puts desktop and mobile shots in their own folders", () => {
    expect(shotPath(LISTING_SHOTS[0])).toBe("docs/screenshots/listing/01-inbox.png");
    expect(shotPath(LISTING_SHOTS[0], "mobile")).toBe("docs/screenshots/listing/mobile/01-inbox.png");
  });

  it.each(LISTING_SHOTS.map((s) => [s.slug, s.caption] as const))("%s caption is short, plain and in the listing doc", (_slug, caption) => {
    expect(caption.length).toBeGreaterThan(10);
    expect(caption.length).toBeLessThanOrEqual(CAPTION_MAX);
    expect(caption).toMatch(/\.$/);
    expect(caption).not.toMatch(/—|!|guarantee|#1|best/i);
    expect(doc).toContain(`"${caption}"`);
  });

  it("every shot waits for something on screen", () => {
    for (const s of LISTING_SHOTS) expect(s.expect.length).toBeGreaterThan(0);
  });

  it("captures desktop at exactly 1600 x 900 and mobile in portrait", () => {
    expect(DESKTOP.deviceScaleFactor).toBe(1);
    expect(expectedSize("desktop")).toEqual({ width: 1600, height: 900 });
    const m = expectedSize("mobile");
    expect(m.height).toBeGreaterThan(m.width);
    expect(MOBILE.width).toBeLessThan(500); // a phone layout, not a narrow desktop
  });

  it("adds listing=1 to demo URLs and keeps their query", () => {
    expect(listingUrl("http://127.0.0.1:3457", "/demo")).toBe("http://127.0.0.1:3457/demo?listing=1");
    expect(listingUrl("http://127.0.0.1:3457/", "/demo?tab=all")).toBe("http://127.0.0.1:3457/demo?tab=all&listing=1");
  });

  it("reads PNG dimensions from the header", () => {
    const header = new Uint8Array(24);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(header.buffer);
    view.setUint32(16, 1600);
    view.setUint32(20, 900);
    expect(pngSize(header)).toEqual({ width: 1600, height: 900 });
    expect(pngSize(new Uint8Array(24))).toBeNull();
  });
});

describe("demo fixtures behind the listing shots", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const orders = demoOrders(now);
  const disputes = demoDisputes(now);
  const policies = policiesFromShop(demoShop());
  // demo.server.ts seeds the store with a $40 minimum.
  const MIN_FIGHT_CENTS = 4000;

  function assessOrder(orderName: string) {
    const raw = disputes.find((d) => d.order?.name === orderName)!;
    expect(raw, orderName).toBeDefined();
    const order = Object.values(orders).find((o) => o.name === orderName)!;
    const d = normalizeDispute(raw);
    return { d, a: assess(d, normalizeOrder(order, policies), { minFightAmountCents: MIN_FIGHT_CENTS, now }) };
  }
  const shot = (slug: string) => LISTING_SHOTS.find((s) => s.slug === slug)!;
  const orderOf = (slug: string) => {
    const s = shot(slug).screen;
    if (!("orderName" in s)) throw new Error(`${slug} has no order`);
    return s.orderName;
  };

  it("inbox: some open disputes are due within 3 days, so the deadline banner shows", () => {
    const soon = disputes.filter(
      (d) => d.status === "NEEDS_RESPONSE" && d.evidenceDueBy && new Date(d.evidenceDueBy).getTime() - now.getTime() <= 3 * 86_400_000,
    );
    expect(soon.length).toBeGreaterThanOrEqual(1);
    // Eight open rows fill the table under the stat row.
    expect(disputes.filter((d) => d.status === "NEEDS_RESPONSE")).toHaveLength(8);
  });

  it("dispute: a strong pack recommended for fighting, with a full checklist", () => {
    const { a } = assessOrder(orderOf("dispute"));
    expect(a.recommendation).toBe("FIGHT");
    expect(a.checklist.length).toBeGreaterThanOrEqual(4);
    expect(a.checklist.filter((i) => i.status === "strong").length).toBeGreaterThanOrEqual(3);
  });

  it("accept-recommendation: a small, weak claim StorePilot says to accept", () => {
    const { d, a } = assessOrder(orderOf("accept-recommendation"));
    expect(a.recommendation).toBe("ACCEPT");
    expect(d.amountCents).toBeLessThan(MIN_FIGHT_CENTS);
    expect(a.reasons.join(" ")).toContain("Evidence is thin");
  });

  it("submit-confirm: uses a dispute the demo seeds with a draft", () => {
    // demo.server.ts drafts the two open disputes with the nearest deadlines.
    const drafted = disputes
      .filter((d) => d.status === "NEEDS_RESPONSE")
      .sort((x, y) => (x.evidenceDueBy ?? "").localeCompare(y.evidenceDueBy ?? ""))
      .slice(0, 2)
      .map((d) => d.order?.name);
    expect(drafted).toContain(orderOf("submit-confirm"));
  });
});
