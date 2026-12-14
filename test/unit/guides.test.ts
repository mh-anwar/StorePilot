import { describe, expect, it } from "vitest";
import { DISPUTE_REASONS } from "../../app/lib/disputes/types";
import {
  cardTitle,
  FIELD_NAMES,
  GUIDE_GROUPS,
  guideBySlug,
  guideFaqJsonLd,
  guideForReason,
  guideJsonLd,
  guideLinks,
  GUIDES,
  relatedGuides,
} from "../../app/lib/guides";
import { demoLinkFor } from "../../app/lib/demo/links";
import { NETWORK_CODES } from "../../app/lib/disputes/network-codes";
import { sitemapXml } from "../../app/routes/sitemap[.]xml";

describe("chargeback guides", () => {
  it("have unique, URL-safe slugs and search-friendly descriptions", () => {
    const slugs = GUIDES.map((g) => g.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const g of GUIDES) {
      expect(g.slug).toMatch(/^[a-z0-9-]+$/);
      expect(g.description.length, g.slug).toBeLessThanOrEqual(160);
      expect(g.evidence.length, g.slug).toBeGreaterThanOrEqual(3);
      for (const r of g.reasons) expect(DISPUTE_REASONS).toContain(r);
    }
  });

  it("cover every Shopify dispute reason", () => {
    for (const r of DISPUTE_REASONS) expect(guideForReason(r)?.group, r).toBe("reason");
  });

  it("cover each reason at most once", () => {
    const reasons = GUIDES.flatMap((g) => g.reasons);
    expect(new Set(reasons).size).toBe(reasons.length);
  });

  it("are found by slug", () => {
    expect(guideBySlug("fraudulent")?.reasons).toContain("FRAUDULENT");
    expect(guideBySlug("unrecognized-charge")?.reasons).toEqual(["UNRECOGNIZED"]);
    expect(guideBySlug("nope")).toBeUndefined();
  });

  it("are all in the sitemap", () => {
    const xml = sitemapXml("https://storepilot.example");
    for (const g of GUIDES) expect(xml).toContain(`<loc>https://storepilot.example/guides/${g.slug}</loc>`);
    expect(xml).not.toContain("/app");
  });
});

it("guide structured data is an Article that can't break out of its script tag", () => {
  const g = { ...GUIDES[0], title: "A </script> title" };
  const raw = guideJsonLd(g, "https://storepilot.example/guides/x");
  expect(raw).not.toContain("<");
  expect(JSON.parse(raw)).toMatchObject({ "@type": "Article", headline: "A </script> title" });
});

it("maps dispute reasons to their dedicated guide", () => {
  expect(guideForReason("UNRECOGNIZED")?.slug).toBe("unrecognized-charge");
  expect(guideForReason("DEBIT_NOT_AUTHORIZED")?.slug).toBe("debit-not-authorized");
  expect(guideForReason("FRAUDULENT")?.slug).toBe("fraudulent");
  expect(guideForReason("CUSTOMER_INITIATED")?.slug).toBe("customer-initiated");
  expect(guideForReason("GENERAL")?.slug).toBe("general-dispute");
  expect(guideForReason("BANK_CANNOT_PROCESS")?.slug).toBe("bank-cannot-process");
  expect(guideForReason("INCORRECT_ACCOUNT_DETAILS")?.slug).toBe("incorrect-account-details");
  expect(guideForReason("INSUFFICIENT_FUNDS")?.slug).toBe("insufficient-funds");
  expect(guideForReason("NOT_A_REASON")).toBeUndefined();
});

describe("guide structure", () => {
  it("puts every guide in a group the index page shows", () => {
    const groups = GUIDE_GROUPS.map((g) => g.id);
    for (const g of GUIDES) expect(groups, g.slug).toContain(g.group);
    for (const id of groups) expect(GUIDES.some((g) => g.group === id), id).toBe(true);
  });

  it("says where the evidence goes for every reason guide, using real Shopify evidence fields", () => {
    for (const g of GUIDES.filter((x) => x.reasons.length)) {
      expect(g.fields?.length, g.slug).toBeGreaterThan(0);
      expect(g.fields!.some((f) => f.fields.includes("uncategorizedText")), g.slug).toBe(true);
    }
    for (const g of GUIDES) {
      for (const f of g.fields ?? []) {
        expect(f.fields.length, g.slug).toBeGreaterThan(0);
        for (const k of f.fields) expect(FIELD_NAMES[k], `${g.slug}: ${k}`).toBeTruthy();
      }
    }
  });

  it("link only to guides that exist", () => {
    for (const g of GUIDES) {
      for (const slug of g.related ?? []) {
        expect(guideBySlug(slug), `${g.slug} -> ${slug}`).toBeDefined();
        expect(slug, g.slug).not.toBe(g.slug);
      }
      expect(relatedGuides(g).length, g.slug).toBe(g.related?.length ?? 0);
    }
  });

  it("include process guides for deadlines and prevention, linked from the inquiry guide", () => {
    for (const slug of ["inquiry", "deadlines", "prevent-chargebacks"]) {
      expect(guideBySlug(slug)?.group, slug).toBe("process");
      expect(guideBySlug(slug)?.reasons, slug).toEqual([]);
    }
    expect(guideBySlug("inquiry")?.related).toEqual(expect.arrayContaining(["deadlines", "prevent-chargebacks"]));
  });

  it("shortens titles for cards", () => {
    expect(cardTitle(guideBySlug("product-not-received")!)).toBe("“product not received”");
    expect(cardTitle(guideBySlug("inquiry")!)).toBe(guideBySlug("inquiry")!.short);
  });

  it("drops related slugs that don't exist or point at the guide itself", () => {
    const g = { ...GUIDES[0], related: ["nope", GUIDES[0].slug, "inquiry"] };
    expect(relatedGuides(g).map((x) => x.slug)).toEqual(["inquiry"]);
  });
});

describe("pillar guide", () => {
  it("is a process guide that links to every reason guide", async () => {
    const { pillarGuide, reasonGuides, PILLAR_SLUG } = await import("../../app/lib/guides");
    const p = pillarGuide();
    expect(p.slug).toBe(PILLAR_SLUG);
    expect(p.slug).toBe("shopify-chargeback-what-to-do");
    expect(p.group).toBe("process");
    expect(p.pillar).toBe(true);
    expect(GUIDES.filter((g) => g.pillar)).toHaveLength(1);
    // Every reason is covered by one of the guides the pillar lists.
    const covered = reasonGuides().flatMap((g) => g.reasons);
    for (const r of DISPUTE_REASONS) expect(covered, r).toContain(r);
  });

  it("covers the questions a merchant has after the email, each section with content", async () => {
    const { pillarGuide } = await import("../../app/lib/guides");
    const ids = (pillarGuide().sections ?? []).map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining(["money", "fee", "deadline", "inquiry-or-chargeback", "fight-or-accept", "respond", "after"]),
    );
    for (const s of pillarGuide().sections ?? []) {
      expect(s.id).toMatch(/^[a-z0-9-]+$/);
      const words = [...(s.paragraphs ?? []), ...(s.steps ?? []), ...(s.bullets ?? [])].join(" ");
      expect(words.length, s.id).toBeGreaterThan(100);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("states StorePilot's real thresholds and default minimum", async () => {
    const { pillarGuide } = await import("../../app/lib/guides");
    const { ACCEPT_THRESHOLD, FIGHT_THRESHOLD } = await import("../../app/lib/disputes/evidence");
    const { DEFAULT_MIN_FIGHT_CENTS } = await import("../../app/lib/should-i-fight");
    const text = (pillarGuide().sections ?? []).find((s) => s.id === "fight-or-accept")!.bullets!.join(" ");
    expect(text).toContain(`${FIGHT_THRESHOLD} or more`);
    expect(text).toContain(`Under ${ACCEPT_THRESHOLD}`);
    expect(text).toContain(`${FIGHT_THRESHOLD + 15} or more`);
    expect(text).toContain(`${DEFAULT_MIN_FIGHT_CENTS / 100} in your store's currency`);
  });
});

describe("example response letters", () => {
  it("every reason guide has a complete example with no unfilled placeholders", async () => {
    const { exampleLetter } = await import("../../app/lib/guides");
    for (const g of GUIDES.filter((x) => x.reasons.length)) {
      const ex = exampleLetter(g);
      expect(ex, g.slug).not.toBeNull();
      expect(ex!.letter.length, g.slug).toBeGreaterThan(400);
      expect(ex!.letter, g.slug).not.toMatch(/\[[^\]]*\]/);
      expect(ex!.letter, g.slug).not.toMatch(/undefined|null|NaN|unknown date/);
      expect(ex!.letter, g.slug).toContain("Fern & Field Supply");
      expect(ex!.letter, g.slug).toContain("#1042");
    }
  });

  it("process guides have none", async () => {
    const { exampleLetter } = await import("../../app/lib/guides");
    for (const g of GUIDES.filter((x) => !x.reasons.length)) expect(exampleLetter(g), g.slug).toBeNull();
  });
});

describe("guide dates and structured data", () => {
  it("have valid dates, never modified before published", async () => {
    const { guideDates } = await import("../../app/lib/guides");
    for (const g of GUIDES) {
      const { published, updated } = guideDates(g);
      expect(published, g.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(updated >= published, g.slug).toBe(true);
    }
  });

  it("Article JSON-LD carries the dates and breadcrumbs name the guide", async () => {
    const { guideBreadcrumbJsonLd, guideDates } = await import("../../app/lib/guides");
    const g = guideBySlug("fraudulent")!;
    const article = JSON.parse(guideJsonLd(g, "https://s.example/guides/fraudulent"));
    expect(article.datePublished).toBe(guideDates(g).published);
    expect(article.dateModified).toBe(guideDates(g).updated);
    expect(article.author).toMatchObject({ "@type": "Organization" });
    expect(article.image).toBe("https://s.example/og.png");
    const crumbs = JSON.parse(guideBreadcrumbJsonLd(g, "https://s.example"));
    expect(crumbs.itemListElement.map((c: { item: string }) => c.item)).toEqual([
      "https://s.example/",
      "https://s.example/guides",
      "https://s.example/guides/fraudulent",
    ]);
  });

  it("sitemap gives every guide a lastmod", () => {
    const xml = sitemapXml("https://storepilot.example");
    for (const g of GUIDES) {
      expect(xml).toMatch(new RegExp(`<loc>https://storepilot.example/guides/${g.slug}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`));
    }
  });
});

// --- Batch 2: long-form guides with FAQs, and the glossary --------------------

/** The long-form guides from batch 2 (W2-12). Each has sections, an FAQ, links and a closing line. */
const LONG_FORM = [
  "shopify-chargeback-fee",
  "how-long-does-a-shopify-chargeback-take",
  "shopify-chargeback-vs-refund",
  "friendly-fraud-shopify",
];

/** Every word a reader sees on a guide page, from the guide's own data. */
function guideText(g: (typeof GUIDES)[number]): string {
  return [
    g.title,
    g.claim,
    ...(g.sections ?? []).flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.steps ?? []), ...(s.bullets ?? [])]),
    ...g.evidence.flatMap((e) => [e.item, e.why]),
    g.accept,
    ...g.mistakes,
    ...(g.faq ?? []).flatMap((f) => [f.q, f.a]),
    ...(g.glossary ?? []).flatMap((t) => [t.term, t.definition]),
    g.closing ?? "",
  ].join(" ");
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Paths the sitemap lists, plus the demo: what a guide may link to. */
function knownPaths(): Set<string> {
  const xml = sitemapXml("https://s.example");
  const paths = [...xml.matchAll(/<loc>https:\/\/s\.example([^<]*)<\/loc>/g)].map((m) => m[1] || "/");
  // Reason-code pages stay up while they are left out of the sitemap (unreviewed).
  return new Set([...paths, "/demo", ...NETWORK_CODES.map((c) => `/reason-codes/${c.slug}`)]);
}

describe("batch 2 long-form guides", () => {
  it("are published, in a group, with sections, an FAQ and a closing line", () => {
    for (const slug of LONG_FORM) {
      const g = guideBySlug(slug);
      expect(g, slug).toBeDefined();
      expect(g!.reasons, slug).toEqual([]);
      expect(GUIDE_GROUPS.map((x) => x.id), slug).toContain(g!.group);
      expect(g!.published, slug).toBe("2026-12-10");
      expect(g!.sections?.length ?? 0, slug).toBeGreaterThanOrEqual(4);
      for (const s of g!.sections ?? []) {
        expect(s.id, slug).toMatch(/^[a-z0-9-]+$/);
        const text = [...(s.paragraphs ?? []), ...(s.steps ?? []), ...(s.bullets ?? [])].join(" ");
        expect(text.length, `${slug}#${s.id}`).toBeGreaterThan(100);
      }
      const ids = (g!.sections ?? []).map((s) => s.id);
      expect(new Set(ids).size, slug).toBe(ids.length);
      expect(g!.faq?.length ?? 0, slug).toBeGreaterThanOrEqual(3);
      expect(g!.faq!.length, slug).toBeLessThanOrEqual(6);
      for (const f of g!.faq!) {
        expect(f.q, slug).toMatch(/\?$/);
        expect(f.a.length, `${slug}: ${f.q}`).toBeGreaterThan(30);
      }
      expect(g!.closing?.length ?? 0, slug).toBeGreaterThan(60);
      expect(g!.related?.length ?? 0, slug).toBeGreaterThan(0);
    }
  });

  it("are 700 to 1300 words of content", () => {
    for (const slug of LONG_FORM) {
      const n = words(guideText(guideBySlug(slug)!));
      expect(n, slug).toBeGreaterThanOrEqual(700);
      expect(n, slug).toBeLessThanOrEqual(1300);
    }
  });

  it("link to guides, tools and reason-code pages", () => {
    for (const slug of LONG_FORM) {
      const links = guideLinks(guideBySlug(slug)!);
      expect(links.length, slug).toBeGreaterThanOrEqual(3);
    }
  });

  it("have no placeholder text", () => {
    for (const slug of LONG_FORM) {
      const text = guideText(guideBySlug(slug)!);
      expect(text, slug).not.toMatch(/\b(TODO|TBD|FIXME|lorem|ipsum|XXX)\b|\[[^\]]*\]|\{\{|\}\}|\bundefined\b|\bnull\b|NaN/i);
    }
  });

  it("publish their questions as FAQPage JSON-LD that can't break out of its script tag", () => {
    for (const slug of LONG_FORM) {
      const g = guideBySlug(slug)!;
      const raw = guideFaqJsonLd(g)!;
      expect(raw, slug).not.toContain("<");
      const data = JSON.parse(raw);
      expect(data["@type"]).toBe("FAQPage");
      expect(data.mainEntity).toHaveLength(g.faq!.length);
      expect(data.mainEntity[0]).toMatchObject({ "@type": "Question", name: g.faq![0].q, acceptedAnswer: { text: g.faq![0].a } });
    }
    expect(guideFaqJsonLd(guideBySlug("fraudulent")!)).toBeNull();
    const evil = { ...GUIDES[0], faq: [{ q: "</script>?", a: "<b>" }] };
    expect(guideFaqJsonLd(evil)).not.toContain("<");
  });

  it("open the demo through demoLinkFor", () => {
    for (const slug of LONG_FORM) {
      const g = guideBySlug(slug)!;
      expect(demoLinkFor(g.demoReason ?? g.slug), slug).toMatch(/^\/demo\?from=guide/);
    }
  });
});

describe("links inside guides", () => {
  it("point at pages and anchors that exist", () => {
    const known = knownPaths();
    for (const g of GUIDES) {
      for (const link of guideLinks(g)) {
        const where = `${g.slug} -> ${link.href}`;
        expect(link.label.trim().length, where).toBeGreaterThan(2);
        const url = new URL(link.href, "https://s.example");
        expect(url.origin, where).toBe("https://s.example");
        expect(known.has(url.pathname), where).toBe(true);
        if (url.hash) {
          const target = guideBySlug(url.pathname.replace(/^\/guides\//, ""));
          const anchors = [...(target?.sections ?? []).map((s) => s.id), ...(target?.glossary ?? []).map((t) => t.id)];
          expect(anchors, where).toContain(url.hash.slice(1));
        }
        if (url.searchParams.has("reason")) {
          expect(DISPUTE_REASONS as readonly string[], where).toContain(url.searchParams.get("reason"));
        }
      }
    }
  });
});
