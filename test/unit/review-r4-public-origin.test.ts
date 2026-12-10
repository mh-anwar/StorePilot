// R4 review: canonical links, og:url, JSON-LD, robots.txt and the sitemap took
// their origin from the request whenever SHOPIFY_APP_URL was unset. That is the
// documented Fly and Render setup (the URL comes from FLY_APP_NAME or
// RENDER_EXTERNAL_URL), where the request reaches the app as http:// with the
// client's own Host header: every canonical URL said http://, and any Host a
// client sent was echoed into the sitemap (served with a public cache header).
import { afterEach, describe, expect, it } from "vitest";
import { configuredAppUrl } from "../../app/lib/app-url";
import { publicOrigin } from "../../app/lib/seo";
import { loader as robots } from "../../app/routes/robots[.]txt";
import { loader as sitemap } from "../../app/routes/sitemap[.]xml";

const KEYS = ["SHOPIFY_APP_URL", "RENDER_EXTERNAL_URL", "FLY_APP_NAME"] as const;
afterEach(() => {
  for (const k of KEYS) delete process.env[k];
});

// What the app sees behind Fly's or Render's proxy: plain http and the client's Host.
const proxied = (path: string, host = "evil.example") =>
  new Request(`http://${host}${path}`, { headers: { "x-forwarded-proto": "https" } });
const args = (request: Request) => ({ request, params: {}, context: {} }) as never;

describe("configuredAppUrl", () => {
  it("prefers SHOPIFY_APP_URL, then Render's URL, then Fly's app name", () => {
    expect(configuredAppUrl({})).toBe("");
    expect(configuredAppUrl({ FLY_APP_NAME: "storepilot" })).toBe("https://storepilot.fly.dev");
    expect(configuredAppUrl({ FLY_APP_NAME: "storepilot", RENDER_EXTERNAL_URL: "https://sp.onrender.com" })).toBe(
      "https://sp.onrender.com",
    );
    expect(
      configuredAppUrl({ FLY_APP_NAME: "storepilot", RENDER_EXTERNAL_URL: "https://sp.onrender.com", SHOPIFY_APP_URL: "https://storepilot.app/" }),
    ).toBe("https://storepilot.app");
  });
});

describe("publicOrigin", () => {
  it("is the Fly URL on Fly, whatever Host the request carries", () => {
    process.env.FLY_APP_NAME = "storepilot";
    expect(publicOrigin(proxied("/guides"))).toBe("https://storepilot.fly.dev");
    expect(publicOrigin(new Request("http://storepilot.fly.dev/guides"))).toBe("https://storepilot.fly.dev");
  });

  it("is Render's external URL on Render", () => {
    process.env.RENDER_EXTERNAL_URL = "https://storepilot.onrender.com";
    expect(publicOrigin(proxied("/guides"))).toBe("https://storepilot.onrender.com");
  });

  it("still puts SHOPIFY_APP_URL first", () => {
    process.env.FLY_APP_NAME = "storepilot";
    process.env.SHOPIFY_APP_URL = "https://storepilot.app/";
    expect(publicOrigin(proxied("/guides"))).toBe("https://storepilot.app");
  });

  it("with nothing configured, uses the request and the proxy's scheme", () => {
    expect(publicOrigin(new Request("http://localhost:3000/guides"))).toBe("http://localhost:3000");
    expect(publicOrigin(proxied("/guides", "demo.example"))).toBe("https://demo.example");
    expect(
      publicOrigin(new Request("http://demo.example/guides", { headers: { "x-forwarded-proto": "http, https" } })),
    ).toBe("http://demo.example");
  });
});

describe("on a Fly deploy without SHOPIFY_APP_URL", () => {
  it("the sitemap and robots.txt never echo the Host header", async () => {
    process.env.FLY_APP_NAME = "storepilot";
    const xml = await ((await sitemap(args(proxied("/sitemap.xml")))) as Response).text();
    expect(xml).not.toContain("evil.example");
    expect(xml).not.toMatch(/<loc>http:\/\//);
    expect(xml).toContain("<loc>https://storepilot.fly.dev/guides</loc>");

    const txt = await ((await robots(args(proxied("/robots.txt")))) as Response).text();
    expect(txt).toContain("Sitemap: https://storepilot.fly.dev/sitemap.xml");
    expect(txt).not.toContain("evil.example");
  });
});
