// "5 min ago" is computed from the clock on the server and again in the
// browser a moment later; across a minute boundary the text differs and
// React 18 throws away the server HTML and re-renders the whole page.
// Elements showing relative time must opt out of the text check.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("relative times are rendered with suppressHydrationWarning", () => {
  const dir = "app/components";
  const offenders: string[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".tsx"))) {
    readFileSync(path.join(dir, name), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (line.includes("timeAgo(") && !line.includes("suppressHydrationWarning")) offenders.push(`${name}:${i + 1}`);
      });
  }
  expect(offenders).toEqual([]);
});
