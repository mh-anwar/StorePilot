import { describe, expect, it } from "vitest";
import { inboxHref, matchesSearch, parseInboxQuery, statusWhere } from "../../app/lib/disputes/inbox-query";

describe("parseInboxQuery", () => {
  it("defaults to the open tab and no search", () => {
    expect(parseInboxQuery(new URLSearchParams(""))).toEqual({ tab: "open", q: "" });
  });
  it("accepts every known tab, including the old closed one", () => {
    for (const tab of ["open", "submitted", "won", "lost", "closed", "all"]) {
      expect(parseInboxQuery(new URLSearchParams({ tab })).tab).toBe(tab);
    }
  });
  it("falls back to open for unknown tabs", () => {
    expect(parseInboxQuery(new URLSearchParams({ tab: "nope" })).tab).toBe("open");
  });
  it("trims and caps the search", () => {
    expect(parseInboxQuery(new URLSearchParams({ q: "  #1019 " })).q).toBe("#1019");
    expect(parseInboxQuery(new URLSearchParams({ q: "x".repeat(500) })).q).toHaveLength(100);
  });
});

describe("inboxHref", () => {
  it("leaves out defaults", () => {
    expect(inboxHref("/app", {})).toBe("/app");
    expect(inboxHref("/app", { tab: "open", q: "  " })).toBe("/app");
  });
  it("keeps the tab and the search together", () => {
    expect(inboxHref("/demo", { tab: "won", q: "maya okafor" })).toBe("/demo?tab=won&q=maya+okafor");
    expect(inboxHref("/app", { q: "#1019" })).toBe("/app?q=%231019");
  });
  it("round-trips through parseInboxQuery", () => {
    const href = inboxHref("/app", { tab: "lost", q: "Devon" });
    expect(parseInboxQuery(new URL(href, "https://x.test").searchParams)).toEqual({ tab: "lost", q: "Devon" });
  });
});

describe("statusWhere", () => {
  it("maps tabs to statuses", () => {
    expect(statusWhere("open")).toEqual({ status: "NEEDS_RESPONSE" });
    expect(statusWhere("submitted")).toEqual({ status: "UNDER_REVIEW" });
    expect(statusWhere("won")).toEqual({ status: "WON" });
    expect(statusWhere("lost")).toEqual({ status: "LOST" });
    expect(statusWhere("closed")).toEqual({ status: { in: ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"] } });
    expect(statusWhere("all")).toEqual({});
  });
});

describe("matchesSearch", () => {
  const row = {
    orderName: "#1019",
    customerName: "José Ruiz",
    customerEmail: "jose.ruiz@example.com",
    shopifyId: "gid://shopify/ShopifyPaymentsDispute/876",
  };
  it("matches the order number with or without #", () => {
    expect(matchesSearch(row, "#1019")).toBe(true);
    expect(matchesSearch(row, "1019")).toBe(true);
    expect(matchesSearch(row, "1020")).toBe(false);
  });
  it("matches customer name and email, ignoring case and accents", () => {
    expect(matchesSearch(row, "jose")).toBe(true);
    expect(matchesSearch(row, "RUIZ")).toBe(true);
    expect(matchesSearch(row, "ruiz@example")).toBe(true);
  });
  it("needs every word to match somewhere", () => {
    expect(matchesSearch(row, "jose 1019")).toBe(true);
    expect(matchesSearch(row, "jose okafor")).toBe(false);
  });
  it("matches the dispute number", () => {
    expect(matchesSearch(row, "876")).toBe(true);
  });
  it("matches everything for an empty query and copes with missing fields", () => {
    expect(matchesSearch({ orderName: null }, "")).toBe(true);
    expect(matchesSearch({ orderName: null }, "x")).toBe(false);
    expect(matchesSearch({ orderName: null }, "#")).toBe(true);
  });
});
