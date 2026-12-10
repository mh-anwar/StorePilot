import { describe, expect, it } from "vitest";
import { normalizeShopDomain } from "../../app/routes/_index/shop-domain";

const shop = (raw: string) => {
  const r = normalizeShopDomain(raw);
  return r.ok ? r.shop : `error: ${r.error}`;
};

describe("install box: what merchants paste becomes their myshopify.com domain", () => {
  it.each([
    ["my-store", "my-store.myshopify.com"],
    ["my-store.myshopify.com", "my-store.myshopify.com"],
    ["https://my-store.myshopify.com/admin", "my-store.myshopify.com"],
    ["http://my-store.myshopify.com/", "my-store.myshopify.com"],
    ["admin.shopify.com/store/my-store", "my-store.myshopify.com"],
    ["https://admin.shopify.com/store/my-store/orders/123?foo=bar", "my-store.myshopify.com"],
    ["  My-Store.MyShopify.com  ", "my-store.myshopify.com"],
    ["my-store.myshopify.com.", "my-store.myshopify.com"],
    ["my-store.myshopify.com:443/admin", "my-store.myshopify.com"],
    ["store123", "store123.myshopify.com"],
  ])("%s", (raw, expected) => {
    expect(shop(raw)).toBe(expected);
  });

  it("explains what's wrong instead of guessing", () => {
    expect(shop("")).toMatch(/^error: Enter/);
    expect(shop("   ")).toMatch(/^error: Enter/);
    expect(shop("mystore.com")).toMatch(/own domain/);
    expect(shop("https://admin.shopify.com/")).toMatch(/no store in it/);
    expect(shop("admin.shopify.com/settings")).toMatch(/no store in it/);
    expect(shop("my store")).toMatch(/letters, numbers and hyphens/);
    expect(shop("-store")).toMatch(/letters, numbers and hyphens/);
    expect(shop("a.b.myshopify.com")).toMatch(/letters, numbers and hyphens/);
    expect(shop("evil.myshopify.com@attacker.example")).toMatch(/^error/);
  });

  it("ignores anything that isn't a string", () => {
    expect(normalizeShopDomain(null).ok).toBe(false);
    expect(normalizeShopDomain(42).ok).toBe(false);
  });
});
