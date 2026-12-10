// Review R3: the deadline digest must only say "the evidence pack and a draft
// are waiting" for disputes that have both. Free and Growth never draft on
// arrival, and Pro only after its background job has run.
import { describe, expect, it } from "vitest";
import { digest } from "../../app/lib/alerts/deadlines.server";
import { PLANS } from "../../app/lib/billing/plans";

type Item = Parameters<typeof digest>[2][number];
const item = (over: Partial<Item> = {}): Item => ({
  id: "d1",
  orderName: "#1041",
  reason: "PRODUCT_NOT_RECEIVED",
  amountCents: 31800,
  currencyCode: "USD",
  hoursLeft: 5 * 24 + 3,
  stage: 99,
  recommendation: null,
  ...over,
});
// The unconditional claim: every dispute in the email has a pack and a draft.
const WAITING = /The evidence pack and a draft are waiting in StorePilot\./;

describe("digest: what it says is waiting", () => {
  it("does not claim a pack and draft for a dispute that has neither", () => {
    for (const plan of [PLANS.free, PLANS.growth, PLANS.pro]) {
      const { text } = digest("Juniper", "j.myshopify.com", [item({ prepared: false })], plan);
      expect(text, plan.key).not.toMatch(WAITING);
      expect(text, plan.key).toContain("Open it in StorePilot to gather the evidence and draft a response.");
      expect(text, plan.key).toContain("Nothing is sent until you do.");
    }
  });

  it("treats an item without the flag as not prepared", () => {
    expect(digest("Juniper", "j.myshopify.com", [item()], PLANS.free).text).not.toMatch(WAITING);
  });

  it("says they are waiting when every dispute has both", () => {
    const { text } = digest("Juniper", "j.myshopify.com", [item({ prepared: true }), item({ id: "d2", orderName: "#1042", prepared: true })], PLANS.pro);
    expect(text).toContain("The evidence pack and a draft are waiting in StorePilot. Review it, edit anything, and submit. Nothing is sent until you do.");
    expect(text).not.toContain("Draft ready.");
  });

  it("with several unprepared disputes, tells the merchant to open each one", () => {
    const { text } = digest("Juniper", "j.myshopify.com", [item(), item({ id: "d2", orderName: "#1042" })], PLANS.growth);
    expect(text).not.toMatch(WAITING);
    expect(text).toContain("Open each one in StorePilot to gather the evidence and draft a response.");
  });

  it("in a mixed digest, counts the prepared ones and marks their lines", () => {
    const { text } = digest(
      "Juniper",
      "j.myshopify.com",
      [item({ prepared: true }), item({ id: "d2", orderName: "#1042" }), item({ id: "d3", orderName: "#1043" })],
      PLANS.growth,
    );
    expect(text).not.toMatch(WAITING);
    expect(text).toContain("An evidence pack and a draft are waiting in StorePilot for 1 of them (marked above).");
    expect(text).toMatch(/- #1041: .*Draft ready\.\n/);
    expect(text).not.toMatch(/- #1042: .*Draft ready\./);
    expect(text).toContain("Nothing is sent until you do.");
  });
});
