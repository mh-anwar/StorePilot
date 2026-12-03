import { describe, expect, it } from "vitest";
import { digest } from "../../app/lib/alerts/deadlines.server";
import { alertStage, deadlinePhrase, needsAlert, STAGE_NEW } from "../../app/lib/disputes/deadline";

const now = new Date("2026-07-15T12:00:00Z");
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const stageAt = (h: number) => alertStage(inHours(h), now);

describe("alert stages", () => {
  it("maps time left to the 7/3/1 day thresholds, inclusive", () => {
    expect(stageAt(14 * 24)).toBe(STAGE_NEW);
    expect(stageAt(7 * 24 + 1)).toBe(STAGE_NEW);
    expect(stageAt(7 * 24)).toBe(7);
    expect(stageAt(4 * 24)).toBe(7);
    expect(stageAt(3 * 24)).toBe(3);
    expect(stageAt(25)).toBe(3);
    expect(stageAt(24)).toBe(1);
    expect(stageAt(1)).toBe(1);
    expect(stageAt(-1)).toBeNull();
    expect(alertStage(null, now)).toBeNull();
  });

  it("alerts once per stage, including the first sighting", () => {
    expect(needsAlert(STAGE_NEW, null)).toBe(true);
    expect(needsAlert(STAGE_NEW, STAGE_NEW)).toBe(false);
    expect(needsAlert(7, STAGE_NEW)).toBe(true);
    expect(needsAlert(7, 7)).toBe(false);
    expect(needsAlert(3, 7)).toBe(true);
    expect(needsAlert(1, 3)).toBe(true);
    expect(needsAlert(1, 1)).toBe(false);
    expect(needsAlert(null, null)).toBe(false);
    // A dispute first seen close to its deadline gets one email, not three.
    expect(needsAlert(stageAt(48), null)).toBe(true);
    expect(stageAt(48)).toBe(3);
  });

  it("words the deadline plainly", () => {
    expect(deadlinePhrase(0)).toBe("due within 24 hours");
    expect(deadlinePhrase(23)).toBe("due within 24 hours");
    expect(deadlinePhrase(30)).toBe("due in 1 day");
    expect(deadlinePhrase(5 * 24 + 3)).toBe("due in 5 days");
  });
});

describe("digest email", () => {
  const item = (over: Partial<Parameters<typeof digest>[2][number]>) => ({
    id: "d1",
    orderName: "#1041",
    reason: "PRODUCT_NOT_RECEIVED",
    amountCents: 31800,
    currencyCode: "USD",
    hoursLeft: 5 * 24 + 3,
    stage: 7,
    recommendation: "FIGHT",
    ...over,
  });

  it("names the order, amount and deadline for a single dispute", () => {
    const { subject, text } = digest("Juniper", "juniper.myshopify.com", [item({})]);
    expect(subject).toBe("Chargeback on #1041 due in 5 days ($318.00)");
    expect(text).toContain("Hi Juniper,");
    expect(text).toContain("StorePilot suggests: fight.");
    expect(text).toContain("https://juniper.myshopify.com/admin/apps");
    expect(text).toMatch(/Nothing is sent until you do/);
  });

  it("leads with the most urgent dispute when there are several", () => {
    const { subject, text } = digest("Juniper", "juniper.myshopify.com", [
      item({ id: "a", orderName: "#1", hoursLeft: 6 * 24 }),
      item({ id: "b", orderName: "#2", hoursLeft: 10, recommendation: null }),
    ]);
    expect(subject).toBe("2 chargebacks need a response, the first due within 24 hours");
    expect(text.indexOf("#2")).toBeLessThan(text.indexOf("#1:"));
  });
});
