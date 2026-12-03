import { expect, it } from "vitest";
import { safeHttpUrl } from "../../app/components/format";

it("keeps http(s) tracking links", () => {
  expect(safeHttpUrl("https://www.ups.com/track?tracknum=1Z999")).toBe("https://www.ups.com/track?tracknum=1Z999");
  expect(safeHttpUrl(" http://tools.usps.com/go/TrackConfirmAction?tLabels=9400 ")).toBe(
    "http://tools.usps.com/go/TrackConfirmAction?tLabels=9400",
  );
});

it("drops script and data URLs and junk", () => {
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "/relative", "not a url", "", null, undefined]) {
    expect(safeHttpUrl(bad)).toBeNull();
  }
});
