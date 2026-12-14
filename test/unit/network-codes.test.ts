import { describe, expect, it } from "vitest";
import {
  codeLabel,
  codesByNetwork,
  lookupNetworkCode,
  NETWORK_CODES,
  networkCodeBySlug,
  networkFromBrand,
} from "../../app/lib/disputes/network-codes";
import { DISPUTE_REASONS } from "../../app/lib/disputes/types";
import { guideBySlug } from "../../app/lib/guides";

describe("network reason codes", () => {
  it("has 25 to 40 entries with unique, URL-safe slugs", () => {
    expect(NETWORK_CODES.length).toBeGreaterThanOrEqual(25);
    expect(NETWORK_CODES.length).toBeLessThanOrEqual(40);
    const slugs = NETWORK_CODES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^(visa|mastercard|amex|discover)-[a-z0-9-]+$/);
    const keys = NETWORK_CODES.map((c) => `${c.network}:${c.code}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("maps every entry to an existing guide and valid Shopify reasons", () => {
    for (const c of NETWORK_CODES) {
      expect(guideBySlug(c.guide), c.slug).toBeDefined();
      expect(c.reasons.length, c.slug).toBeGreaterThan(0);
      for (const r of c.reasons) expect(DISPUTE_REASONS, c.slug).toContain(r);
      expect(c.evidence.length, c.slug).toBeGreaterThanOrEqual(2);
      expect(c.title && c.claim && c.name, c.slug).toBeTruthy();
      // Written from memory: the owner proofreads before flipping this.
      expect(c.reviewed).toBe(false);
    }
  });

  it("covers the codes merchants search for most", () => {
    for (const slug of ["visa-10-4", "visa-13-1", "visa-12-6-1", "mastercard-4853", "mastercard-4837", "amex-f29", "amex-c08", "discover-ua02", "discover-aa"]) {
      expect(networkCodeBySlug(slug), slug).toBeDefined();
    }
  });

  it.each([
    ["10.4", "visa-10-4"],
    [" 10.4 ", "visa-10-4"],
    ["Visa 10.4", "visa-10-4"],
    ["VISA reason code 10.4", "visa-10-4"],
    ["visa-10-4", "visa-10-4"],
    ["10-4", "visa-10-4"],
    ["12.6.1", "visa-12-6-1"],
    ["4853", "mastercard-4853"],
    ["Mastercard 4853", "mastercard-4853"],
    ["MC 4837", "mastercard-4837"],
    ["f29", "amex-f29"],
    ["American Express C08", "amex-c08"],
    ["Amex: P05", "amex-p05"],
    ["Discover UA02", "discover-ua02"],
    ["(13.1)", "visa-13-1"],
  ])("finds %j", (input, slug) => expect(lookupNetworkCode(input)?.slug).toBe(slug));

  it.each([null, undefined, "", "   ", "9999", "12.6", "visa", "Mastercard 10.4"])("returns null for %j", (input) => {
    expect(lookupNetworkCode(input)).toBeNull();
  });

  it("uses the card brand as a hint only", () => {
    expect(lookupNetworkCode("10.4", "Visa")?.network).toBe("visa");
    // A Visa-format code on a card Shopify labels differently is still Visa's.
    expect(lookupNetworkCode("10.4", "mastercard")?.network).toBe("visa");
    expect(lookupNetworkCode("4853", "American Express")?.network).toBe("mastercard");
    expect(networkFromBrand("VISA Debit")).toBe("visa");
    expect(networkFromBrand("Master Card")).toBe("mastercard");
    expect(networkFromBrand("Bogus")).toBeNull();
    expect(networkFromBrand(null)).toBeNull();
  });

  it("groups by network in display order and labels codes", () => {
    const groups = codesByNetwork();
    expect(groups.map((g) => g.network)).toEqual(["visa", "mastercard", "amex", "discover"]);
    expect(groups.reduce((n, g) => n + g.codes.length, 0)).toBe(NETWORK_CODES.length);
    expect(codeLabel(networkCodeBySlug("amex-f29")!)).toBe("American Express F29");
  });
});

describe("reason code pages", () => {
  it("are in the sitemap with the index only once reviewed", async () => {
    const { sitemapXml } = await import("../../app/routes/sitemap[.]xml");
    const xml = sitemapXml("https://storepilot.example");
    expect(xml).toContain("<loc>https://storepilot.example/reason-codes</loc>");
    for (const c of NETWORK_CODES) {
      const listed = xml.includes(`<loc>https://storepilot.example/reason-codes/${c.slug}</loc>`);
      expect(listed, c.slug).toBe(c.reviewed);
    }
  });

  it("structured data is an Article and breadcrumbs, plus the FAQ once reviewed, and can't break out of its script tag", async () => {
    const { networkCodeJsonLd } = await import("../../app/lib/disputes/network-codes");
    const c = { ...networkCodeBySlug("visa-10-4")!, claim: "A </script> claim" };
    const url = "https://storepilot.example/reason-codes/visa-10-4";
    const json = networkCodeJsonLd(c, url, "https://storepilot.example");
    expect(json).not.toContain("</script>");
    const data = JSON.parse(json);
    expect(data["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Article", "BreadcrumbList"]);
    expect(data["@graph"][0]).toMatchObject({ datePublished: expect.any(String), dateModified: expect.any(String) });
    const reviewed = JSON.parse(networkCodeJsonLd({ ...c, reviewed: true }, url, "https://storepilot.example"));
    expect(reviewed["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Article", "BreadcrumbList", "FAQPage"]);
    expect(reviewed["@graph"][2].mainEntity[0].name).toBe("What does Visa 10.4 mean?");
  });

  it("the lookup box redirects to a known code and reports an unknown one", async () => {
    const { loader } = await import("../../app/routes/reason-codes._index");
    const call = (qs: string) => loader({ request: new Request(`https://storepilot.example/reason-codes${qs}`), params: {}, context: {} } as never);
    let thrown: unknown;
    try {
      call("?code=Visa+10.4");
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).headers.get("Location")).toBe("/reason-codes/visa-10-4");
    expect(call("?code=zzz")).toMatchObject({ notFound: "zzz" });
    expect(call("")).toMatchObject({ notFound: null });
  });

  it("detail pages 404 on unknown slugs and link a real guide", async () => {
    const { loader } = await import("../../app/routes/reason-codes.$slug");
    const call = (slug: string) => loader({ request: new Request(`https://storepilot.example/reason-codes/${slug}`), params: { slug }, context: {} } as never);
    await expect(call("visa-99-9")).rejects.toMatchObject({ status: 404 });
    const data = await call("mastercard-4853");
    expect(data.label).toBe("Mastercard 4853");
    expect(data.guide.slug).toBe("general-dispute");
    // 4853 covers several Shopify reasons: each gets its own guide link.
    expect(data.alsoGuides.map((g) => g.slug)).toEqual(["product-not-received", "product-unacceptable", "credit-not-processed", "subscription-cancelled"]);
  });
});
