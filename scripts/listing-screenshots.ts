// Captures the App Store listing screenshots from the public demo at exactly
// 1600 x 900 (1x), without the demo bar, into docs/screenshots/listing/.
// The shots, captions and fixture choices live in scripts/listing-shots.ts.
//
//   pnpm build
//   RESEND_API_KEY=unused ALERTS_FROM_EMAIL=alerts@example.com PORT=3457 pnpm start &
//   BASE_URL=http://127.0.0.1:3457 pnpm screenshots:listing
//
// The two email variables only make Settings show the alerts as switched on
// (without them it shows an "Emails aren't switched on" warning, which doesn't
// belong in a listing). Nothing is sent: the script never presses "Send a test
// email" and the deadline cron isn't called.
//
// Options (env):
//   BASE_URL     server to capture from (default http://127.0.0.1:3457)
//   MOBILE=1     also capture phone-width shots into docs/screenshots/listing/mobile/
//   ONLY=inbox   capture one shot by slug (comma-separated for several)
//   CHROME_PATH  browser (default /usr/bin/google-chrome)
//
// Each browser context gets its own demo store (the sp_demo cookie), seeded
// fresh, so every run starts from the same rows. It never submits anything.

import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  DESKTOP,
  expectedSize,
  LISTING_SHOTS,
  listingUrl,
  MOBILE,
  pngSize,
  shotPath,
  type ListingShot,
  type Variant,
} from "./listing-shots";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3457";
const ONLY = process.env.ONLY?.split(",").map((s) => s.trim()).filter(Boolean);
const VARIANTS: Variant[] = process.env.MOBILE === "1" ? ["desktop", "mobile"] : ["desktop"];

const warnings: string[] = [];

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  // Polaris web components upgrade after the script loads.
  await page.waitForFunction(() => customElements.get("s-page") !== undefined, null, { timeout: 15_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // Let the components finish their first layout (badges, tables, icons).
  await page.waitForTimeout(600);
}

async function visit(page: Page, path: string) {
  await page.goto(listingUrl(BASE, path));
  await settle(page);
  if (await page.locator("nav.sp-bar").count()) {
    throw new Error(`demo bar still showing on ${path}: is the server running a build with ?listing=1 support?`);
  }
}

async function expectText(page: Page, shot: ListingShot) {
  for (const text of shot.expect) {
    await page
      .getByText(text)
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {
        throw new Error(`${shot.slug}: expected "${text}" on screen`);
      });
  }
}

/** The demo's dispute ids are database ids, so find the row by order name. */
async function disputePath(page: Page, orderName: string): Promise<string> {
  await visit(page, "/demo?tab=all");
  const link = page.locator('s-link[href*="/disputes/"]').filter({ hasText: new RegExp(`^\\s*${orderName}\\s*$`) });
  const href = await link.first().getAttribute("href", { timeout: 15_000 });
  if (!href) throw new Error(`no dispute row for ${orderName}`);
  return new URL(href, BASE).pathname;
}

async function frame(page: Page, shot: ListingShot) {
  const s = shot.screen;
  switch (s.kind) {
    case "inbox": {
      await visit(page, "/demo");
      await page.locator("s-table-row").nth(7).waitFor({ timeout: 15_000 });
      break;
    }
    case "dispute": {
      await visit(page, await disputePath(page, s.orderName));
      break;
    }
    case "submit-confirm": {
      await visit(page, await disputePath(page, s.orderName));
      await page.getByRole("button", { name: "Submit to the bank…" }).click();
      const heading = page.getByText("Submit this response to the bank?").filter({ visible: true }).first();
      await heading.waitFor({ timeout: 15_000 });
      // Show the end of the letter, the warning and its buttons together.
      await page.getByRole("button", { name: "Cancel" }).scrollIntoViewIfNeeded();
      await page.evaluate(() => {
        const banner = [...document.querySelectorAll("s-banner")].find((b) =>
          b.getAttribute("heading")?.startsWith("Submit this response"),
        );
        banner?.scrollIntoView({ block: "center" });
      });
      break;
    }
    case "settings": {
      await visit(page, "/demo/settings");
      await page.evaluate((heading) => {
        const section = document.querySelector(`s-section[heading="${heading}"]`);
        section?.scrollIntoView({ block: "start" });
        window.scrollBy(0, -16);
      }, s.section);
      if (await page.getByText("Emails aren't switched on").filter({ visible: true }).count()) {
        warnings.push(
          "settings: the server has no email settings, so the shot shows the 'Emails aren't switched on' warning. " +
            "Restart it with RESEND_API_KEY and ALERTS_FROM_EMAIL set (any values) and run with ONLY=settings.",
        );
      }
      break;
    }
  }
  await expectText(page, shot);
  // Scrolling can trigger lazy layout; give it a beat.
  await page.waitForTimeout(300);
}

async function capture(browser: Browser, variant: Variant, shots: readonly ListingShot[]) {
  const v = variant === "mobile" ? MOBILE : DESKTOP;
  const context = await browser.newContext({
    viewport: { width: v.width, height: v.height },
    deviceScaleFactor: v.deviceScaleFactor,
    isMobile: variant === "mobile",
    hasTouch: variant === "mobile",
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  try {
    for (const shot of shots) {
      await frame(page, shot);
      const path = shotPath(shot, variant);
      mkdirSync(dirname(path), { recursive: true });
      await page.screenshot({ path, animations: "disabled", caret: "hide" });
      const size = pngSize(readFileSync(path));
      const want = expectedSize(variant);
      if (!size || size.width !== want.width || size.height !== want.height) {
        throw new Error(`${path} is ${size ? `${size.width}x${size.height}` : "not a PNG"}, expected ${want.width}x${want.height}`);
      }
      console.log(`  ->  ${path}  (${size.width}x${size.height})  "${shot.caption}"`);
    }
  } finally {
    await context.close();
  }
}

async function main() {
  const shots = ONLY ? LISTING_SHOTS.filter((s) => ONLY.includes(s.slug)) : LISTING_SHOTS;
  if (shots.length === 0) throw new Error(`ONLY=${process.env.ONLY} matches no shot`);

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
    headless: true,
  });
  try {
    // Each capture() context is a new visitor with a freshly seeded store, so
    // there is nothing to reset; just check the demo is up.
    const probe = await browser.newContext();
    const res = await probe.request.get(`${BASE}/demo`);
    if (!res.ok()) throw new Error(`demo unavailable: ${res.status()} (is DEMO_MODE off on this server?)`);
    await probe.close();

    for (const variant of VARIANTS) {
      console.log(`${variant}:`);
      await capture(browser, variant, shots);
    }
  } finally {
    await browser.close();
  }
  for (const w of warnings) console.warn(`  !!  ${w}`);
  console.log("listing screenshots done");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
