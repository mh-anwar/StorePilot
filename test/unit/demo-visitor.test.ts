import { describe, expect, it } from "vitest";
import { DEMO_SHOP_DOMAIN } from "../../app/lib/demo/fixtures";
import {
  CRAWLER_DEMO_ID,
  demoCookieHeader,
  demoIdFromCookie,
  demoIdFromDomain,
  demoShopDomain,
  isCrawler,
  isReservedDemoDomain,
  newDemoId,
} from "../../app/lib/demo/visitor";

const ID = "0123456789abcdef0123456789abcdef";

describe("demo visitor ids", () => {
  it("are 128 random bits as 32 hex characters", () => {
    const ids = new Set(Array.from({ length: 200 }, newDemoId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
  });

  it("reads only a well-formed sp_demo cookie", () => {
    expect(demoIdFromCookie(`a=1; sp_demo=${ID}; b=2`)).toBe(ID);
    expect(demoIdFromCookie(`sp_demo=${ID}`)).toBe(ID);
    expect(demoIdFromCookie(null)).toBeNull();
    expect(demoIdFromCookie("sp_demo=")).toBeNull();
    expect(demoIdFromCookie(`sp_demo=${ID.toUpperCase()}`)).toBeNull();
    expect(demoIdFromCookie("sp_demo=../../etc")).toBeNull();
    expect(demoIdFromCookie(`sp_demo=${CRAWLER_DEMO_ID}`)).toBeNull();
    expect(demoIdFromCookie(`xsp_demo=${ID}`)).toBeNull();
  });

  it("maps ids to demo-only domains and back", () => {
    expect(demoShopDomain(ID)).toBe(`demo-${ID}.storepilot.local`);
    expect(demoIdFromDomain(demoShopDomain(ID))).toBe(ID);
    expect(demoIdFromDomain(demoShopDomain(CRAWLER_DEMO_ID))).toBe(CRAWLER_DEMO_ID);
    expect(demoIdFromDomain("real-store.myshopify.com")).toBeNull();
    expect(() => demoShopDomain("not-an-id")).toThrow();
  });

  it("reserves demo domains, old and new, and nothing else", () => {
    expect(isReservedDemoDomain(demoShopDomain(ID))).toBe(true);
    expect(isReservedDemoDomain(DEMO_SHOP_DOMAIN)).toBe(true);
    expect(isReservedDemoDomain("x.storepilot.local")).toBe(true);
    expect(isReservedDemoDomain("juniper-trail.myshopify.com")).toBe(false);
  });

  it("sets an httpOnly, SameSite=Lax cookie, Secure behind https", () => {
    const plain = demoCookieHeader(ID, new Request("http://127.0.0.1:3457/demo"));
    expect(plain).toContain(`sp_demo=${ID}`);
    expect(plain).toContain("HttpOnly");
    expect(plain).toContain("SameSite=Lax");
    expect(plain).toContain("Path=/");
    expect(plain).not.toContain("Secure");
    const proxied = demoCookieHeader(
      ID,
      new Request("http://internal:3000/demo", { headers: { "x-forwarded-proto": "https" } }),
    );
    expect(proxied).toContain("Secure");
    expect(demoCookieHeader(ID, new Request("https://storepilot.app/demo"))).toContain("Secure");
  });

  it("spots crawlers but not browsers (including headless Chrome)", () => {
    expect(isCrawler("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toBe(true);
    expect(isCrawler("Mozilla/5.0 (compatible; bingbot/2.0)")).toBe(true);
    expect(isCrawler("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36")).toBe(false);
    expect(isCrawler("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15")).toBe(false);
    expect(isCrawler(null)).toBe(false);
  });

  it("also catches scripts, monitors and link previews, but not CUBOT phones", () => {
    for (const ua of ["curl/8.5.0", "python-requests/2.32", "Go-http-client/1.1", "WhatsApp/2.23.20.0", "Mozilla/5.0 (compatible; GoogleOther)", "UptimeRobot/2.0"]) {
      expect(isCrawler(ua), ua).toBe(true);
    }
    expect(isCrawler("Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36")).toBe(false);
  });
});
