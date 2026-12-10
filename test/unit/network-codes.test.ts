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
