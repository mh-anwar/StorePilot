import { afterEach, describe, expect, it } from "vitest";
import {
  articleData,
  breadcrumbData,
  canonicalUrl,
  jsonLd,
  PAGE_UPDATED,
  pageMeta,
  publicOrigin,
  sitemapFrom,
  socialImage,
} from "../../app/lib/seo";
import { robotsTxt } from "../../app/routes/robots[.]txt";
import { sitemapXml } from "../../app/routes/sitemap[.]xml";

afterEach(() => {
  delete process.env.SHOPIFY_APP_URL;
});

it("uses the configured app URL over the request origin, without a trailing slash", () => {
  expect(publicOrigin(new Request("http://internal:3000/guides"))).toBe("http://internal:3000");
  process.env.SHOPIFY_APP_URL = "https://storepilot.example/";
  expect(publicOrigin(new Request("http://internal:3000/guides"))).toBe("https://storepilot.example");
});

it("gives crawlers an absolute 1200x630 image and a large Twitter card", () => {
  const tags = socialImage("https://storepilot.example");
  expect(tags).toContainEqual({ property: "og:image", content: "https://storepilot.example/og.png" });
  expect(tags).toContainEqual({ name: "twitter:card", content: "summary_large_image" });
});

describe("canonical URLs", () => {
  it("are absolute, with no trailing slash except the home page", () => {
    expect(canonicalUrl("https://s.example/", "/")).toBe("https://s.example/");
    expect(canonicalUrl("https://s.example", "/guides/")).toBe("https://s.example/guides");
    expect(canonicalUrl("https://s.example", "guides/fraudulent")).toBe("https://s.example/guides/fraudulent");
  });

  it("go in every public page's meta, matching og:url", () => {
    const tags = pageMeta({ title: "T", description: "D", path: "/calculator", origin: "https://s.example" });
    expect(tags).toContainEqual({ tagName: "link", rel: "canonical", href: "https://s.example/calculator" });
    expect(tags).toContainEqual({ property: "og:url", content: "https://s.example/calculator" });
    expect(tags).toContainEqual({ name: "description", content: "D" });
  });

  it("are left out rather than relative when the origin is unknown", () => {
    const tags = pageMeta({ title: "T", description: "D", path: "/calculator", origin: undefined });
    expect(tags.some((t) => "rel" in t)).toBe(false);
  });
});

describe("structured data", () => {
  it("Article has dates, an Organization author and an absolute image", () => {
    const a = articleData({
      title: "T",
      description: "D",
      url: "https://s.example/guides/x",
      origin: "https://s.example",
      published: "2026-11-26",
      modified: "2026-12-10",
    });
    expect(a).toMatchObject({
      "@type": "Article",
      datePublished: "2026-11-26",
      dateModified: "2026-12-10",
      author: { "@type": "Organization", name: "StorePilot" },
      image: "https://s.example/og.png",
    });
  });

  it("BreadcrumbList starts at the home page and numbers from 1", () => {
    const b = breadcrumbData("https://s.example", [{ name: "Guides", path: "/guides" }]);
    expect(b.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "StorePilot", item: "https://s.example/" },
      { "@type": "ListItem", position: 2, name: "Guides", item: "https://s.example/guides" },
    ]);
  });

  it("can't break out of its script tag", () => {
    const raw = jsonLd({ name: "</script><script>alert(1)</script>" });
    expect(raw).not.toContain("<");
    expect(JSON.parse(raw).name).toBe("</script><script>alert(1)</script>");
  });
});

describe("sitemap", () => {
  it("writes lastmod only when a date is known", () => {
    const xml = sitemapFrom("https://s.example", [{ path: "/a", lastmod: "2026-12-10" }, { path: "/b" }]);
    expect(xml).toContain("<url><loc>https://s.example/a</loc><lastmod>2026-12-10</lastmod></url>");
    expect(xml).toContain("<url><loc>https://s.example/b</loc></url>");
  });

  it("lists every public page with a valid lastmod", () => {
    const xml = sitemapXml("https://s.example");
    for (const path of Object.keys(PAGE_UPDATED)) {
      expect(xml, path).toContain(`<loc>${canonicalUrl("https://s.example", path)}</loc><lastmod>`);
    }
    for (const m of xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) expect(m[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(xml).not.toContain("/app");
  });
});

it("robots.txt keeps crawlers out of the embedded app and points at the sitemap", () => {
  const txt = robotsTxt("https://s.example");
  expect(txt).toContain("Disallow: /app");
  expect(txt).toContain("Sitemap: https://s.example/sitemap.xml");
});
