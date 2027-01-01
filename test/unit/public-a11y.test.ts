// Server-renders every public page (landing, guides, tools, calculator,
// comparison, reason codes, privacy) and checks the basics search visitors and
// screen readers rely on: one <h1>, headings in order, the shared landmarks and
// skip link, a label for every form control, and alt text plus a size for every
// image. Plain string checks on the HTML, so it stays fast.
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider, type LoaderFunction } from "react-router";
import { describe, expect, it } from "vitest";

import * as landing from "../../app/routes/_index/route";
import * as calculator from "../../app/routes/calculator";
import * as compare from "../../app/routes/compare.percentage-fee-chargeback-services";
import * as guide from "../../app/routes/guides.$slug";
import * as guides from "../../app/routes/guides._index";
import * as privacy from "../../app/routes/privacy";
import * as notFound from "../../app/routes/$";
import * as reasonCode from "../../app/routes/reason-codes.$slug";
import * as reasonCodes from "../../app/routes/reason-codes._index";
import * as letter from "../../app/routes/tools.response-letter/route";
import * as fight from "../../app/routes/tools.should-i-fight/route";
import { NETWORK_CODES } from "../../app/lib/disputes/network-codes";
import { GUIDES } from "../../app/lib/guides";

type RouteModule = { default: ComponentType; loader?: unknown };

const ROUTES: Array<{ path: string; mod: RouteModule }> = [
  { path: "/", mod: landing },
  { path: "/guides", mod: guides },
  { path: "/guides/:slug", mod: guide },
  { path: "/tools/should-i-fight", mod: fight },
  { path: "/tools/response-letter", mod: letter },
  { path: "/calculator", mod: calculator },
  { path: "/compare/percentage-fee-chargeback-services", mod: compare },
  { path: "/reason-codes", mod: reasonCodes },
  { path: "/reason-codes/:slug", mod: reasonCode },
  { path: "/privacy", mod: privacy },
  { path: "*", mod: notFound },
];

const routes = ROUTES.map((r) => ({
  id: r.path,
  path: r.path,
  loader: r.mod.loader as LoaderFunction | undefined,
  Component: r.mod.default,
}));
const handler = createStaticHandler(routes);

async function render(url: string): Promise<string> {
  const context = await handler.query(new Request(`http://localhost${url}`));
  if (context instanceof Response) throw new Error(`${url} answered ${context.status}`);
  if (context.errors) throw new Error(`${url} failed: ${JSON.stringify(context.errors)}`);
  const router = createStaticRouter(handler.dataRoutes, context);
  return renderToString(createElement(StaticRouterProvider, { router, context, hydrate: false }));
}

type Tag = { name: string; close: boolean; attrs: Record<string, string>; at: number };

function tags(html: string): Tag[] {
  const out: Tag[] = [];
  // Script and style bodies aren't markup.
  const clean = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => " ".repeat(m.length));
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)) attrs[a[1].toLowerCase()] = a[2] ?? "";
    out.push({ name: m[2].toLowerCase(), close: m[1] === "/", attrs, at: m.index });
  }
  return out;
}

function problems(html: string): string[] {
  const list = tags(html);
  const found: string[] = [];
  const opening = list.filter((t) => !t.close);
  const ids = new Set(opening.map((t) => t.attrs.id).filter(Boolean));
  const labelFor = new Set(opening.filter((t) => t.name === "label").map((t) => t.attrs.for));

  const h1 = opening.filter((t) => t.name === "h1").length;
  if (h1 !== 1) found.push(`${h1} <h1> elements`);

  const levels = opening.filter((t) => /^h[1-6]$/.test(t.name)).map((t) => Number(t.name[1]));
  levels.forEach((l, i) => {
    if (i > 0 && l > levels[i - 1] + 1) found.push(`heading jumps from h${levels[i - 1]} to h${l}`);
  });
  if (levels[0] !== 1) found.push(`first heading is h${levels[0]}, not h1`);

  const count = (name: string) => opening.filter((t) => t.name === name).length;
  if (count("main") !== 1) found.push(`${count("main")} <main> elements`);
  if (count("header") < 1) found.push("no <header>");
  if (count("footer") < 1) found.push("no <footer>");
  if (!opening.some((t) => t.name === "a" && t.attrs.href === "#main")) found.push("no skip link to #main");
  if (!opening.some((t) => t.name === "main" && t.attrs.id === "main")) found.push("<main> has no id=main");

  let labelDepth = 0;
  for (const t of list) {
    if (t.name === "label") labelDepth += t.close ? -1 : 1;
    if (t.close) continue;
    const isControl =
      t.name === "select" ||
      t.name === "textarea" ||
      (t.name === "input" && !["hidden", "submit", "button", "reset"].includes(t.attrs.type ?? "text"));
    if (isControl) {
      const labelled =
        labelDepth > 0 ||
        (t.attrs.id && labelFor.has(t.attrs.id)) ||
        Boolean(t.attrs["aria-label"]?.trim()) ||
        Boolean(t.attrs["aria-labelledby"]);
      if (!labelled) found.push(`<${t.name} name="${t.attrs.name ?? ""}"> has no label`);
    }
    if (t.name === "img") {
      if (!("alt" in t.attrs)) found.push(`<img src="${t.attrs.src}"> has no alt`);
      if (!t.attrs.width || !t.attrs.height) found.push(`<img src="${t.attrs.src}"> has no width/height`);
    }
    for (const key of ["aria-labelledby", "aria-describedby", "for"] as const) {
      for (const ref of (t.attrs[key] ?? "").split(/\s+/).filter(Boolean)) {
        if (!ids.has(ref)) found.push(`<${t.name} ${key}="${ref}"> points at a missing id`);
      }
    }
    if (t.name === "a" && t.attrs.href !== undefined && t.attrs.href.trim() === "") found.push("<a> with an empty href");
    if (t.name === "th" && t.attrs.scope === "col") {
      const end = list.find((x) => x.close && x.name === "th" && x.at > t.at);
      if (end && !html.slice(t.at, end.at).replace(/<[^>]*>/g, "").trim()) found.push("empty table header");
    }
  }
  return found;
}

// Pages move into this list as they move onto the shared PublicPage frame.
const pages = [
  "/",
  "/guides",
  ...GUIDES.map((g) => `/guides/${g.slug}`),
  "/privacy",
  "/calculator",
  "/compare/percentage-fee-chargeback-services",
  "/tools/should-i-fight",
  "/tools/response-letter",
  "/no-such-page",
  "/reason-codes",
  ...NETWORK_CODES.map((c) => `/reason-codes/${c.slug}`),
];

describe("public pages: headings, landmarks, labels and images", () => {
  it.each(pages)("%s", async (url) => {
    const html = await render(url);
    expect(html.length).toBeGreaterThan(500);
    expect(problems(html)).toEqual([]);
    if (url === "/") {
      expect(html).not.toContain('name="shop"');
      expect(html).toContain("https://admin.shopify.com/");
    }
  });
});

describe("the checker itself", () => {
  it("catches the mistakes it looks for", () => {
    const bad = `<div><h1>A</h1><h1>B</h1><h4>C</h4><input name="x"><select></select><img src="/a.png"><table><tr><th scope="col"></th></tr></table></div>`;
    const found = problems(bad);
    expect(found).toEqual(
      expect.arrayContaining([
        "2 <h1> elements",
        "heading jumps from h1 to h4",
        "no <header>",
        "no <footer>",
        "no skip link to #main",
        '<input name="x"> has no label',
        '<select name=""> has no label',
        '<img src="/a.png"> has no alt',
        '<img src="/a.png"> has no width/height',
        "empty table header",
      ]),
    );
  });

  it("accepts wrapped, for= and aria-label labels", () => {
    const ok = `<a href="#main">Skip</a><header></header><main id="main"><h1>A</h1><h2>B</h2><label>Name <input name="a"></label><label for="b">B</label><input id="b"><select aria-label="Currency"></select><img src="/x.png" alt="" width="1" height="1"></main><footer></footer>`;
    expect(problems(ok)).toEqual([]);
  });
});
