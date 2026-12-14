// The packet download's error line: the route's own short refusals pass
// through; a gateway's HTML page or a JSON body never reaches the page.
import { expect, it } from "vitest";
import { downloadErrorText } from "../../app/lib/disputes/packet/PacketDownload";

const text = (body: string, status: number, type = "text/plain; charset=utf-8") =>
  new Response(body, { status, headers: { "Content-Type": type } });

it("shows the route's own plain-text refusal", async () => {
  expect(await downloadErrorText(text("Dispute not found", 404))).toBe("Dispute not found.");
});

it("never shows an HTML or JSON body, and words it by status", async () => {
  const gateway = await downloadErrorText(text("<html><body>502 Bad Gateway</body></html>", 502, "text/html"));
  expect(gateway).toBe("The packet couldn't be made just now. Try again in a moment.");
  expect(await downloadErrorText(text('{"error":"x"}', 401, "application/json"))).toMatch(/Reload the page/);
  expect(await downloadErrorText(text("<b>gone</b>", 410))).toMatch(/isn't available/);
});
