// The privacy page must name what actually leaves the app: merchant notes go to
// Anthropic with the pack (pack.server.ts draftEvidence), alert and summary
// emails go through Resend (alerts/email.server.ts).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { privacyContact } from "../../app/routes/privacy";

const page = readFileSync(new URL("../../app/routes/privacy.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");

it("says merchant notes are sent to Anthropic with the evidence pack", () => {
  expect(page).toMatch(/evidence pack for a dispute and any notes you added to it are sent to Anthropic/);
});

it("names Resend for alert emails", () => {
  expect(page).toMatch(/through Resend/);
});

it("lists checkout attributes, which can hold personal details", () => {
  expect(page).toMatch(/checkout attributes/);
});

it("never shows the .env.example placeholder as the privacy contact", () => {
  expect(privacyContact(undefined)).toBeNull();
  expect(privacyContact("privacy@example.com")).toBeNull();
  expect(privacyContact("not an email")).toBeNull();
  expect(privacyContact(" privacy@storepilot.app ")).toBe("privacy@storepilot.app");
});
