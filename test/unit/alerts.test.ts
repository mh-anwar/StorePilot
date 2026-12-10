import { describe, expect, it } from "vitest";
import { digest, manageLine } from "../../app/lib/alerts/deadlines.server";
import { textToHtml } from "../../app/lib/alerts/email.server";
import { planAlertStage, PLANS } from "../../app/lib/billing/plans";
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
    const { subject, text } = digest("Juniper", "juniper.myshopify.com", [item({})], PLANS.growth);
    expect(subject).toBe("Chargeback on #1041 due in 5 days ($318.00)");
    expect(text).toContain("Hi Juniper,");
    expect(text).toContain("StorePilot suggests: fight.");
    expect(text).toContain("https://juniper.myshopify.com/admin/apps");
    expect(text).toMatch(/Nothing is sent until you do/);
  });

  it("adds the due time in the shop's zone when it is known", () => {
    const { text } = digest("Juniper", "juniper.myshopify.com", [item({ dueBy: "Dec 10, 11:59 PM EST" })], PLANS.growth);
    expect(text).toContain("due in 5 days (by Dec 10, 11:59 PM EST).");
    expect(digest("Juniper", "juniper.myshopify.com", [item({})], PLANS.growth).text).toContain("due in 5 days.");
  });

  it("leads with the most urgent dispute when there are several", () => {
    const { subject, text } = digest("Juniper", "juniper.myshopify.com", [
      item({ id: "a", orderName: "#1", hoursLeft: 6 * 24 }),
      item({ id: "b", orderName: "#2", hoursLeft: 10, recommendation: null }),
    ], PLANS.growth);
    expect(subject).toBe("2 chargebacks need a response, the first due within 24 hours");
    expect(text.indexOf("#2")).toBeLessThan(text.indexOf("#1:"));
  });

  it("ends with a link to settings, and tells Free stores what Growth adds in one line", () => {
    const paid = digest("Juniper", "juniper.myshopify.com", [item({})], PLANS.growth).text;
    expect(paid.trimEnd().endsWith(manageLine("juniper.myshopify.com"))).toBe(true);
    process.env.SHOPIFY_API_KEY = "client-id";
    expect(manageLine("j.myshopify.com")).toBe(
      "Change the address or turn these emails off in StorePilot settings: https://j.myshopify.com/admin/apps/client-id/app/settings",
    );
    delete process.env.SHOPIFY_API_KEY;
    expect(paid).not.toMatch(/Growth adds/);
    const free = digest("Juniper", "juniper.myshopify.com", [item({ stage: 99 })], PLANS.free).text;
    expect(free.match(/Growth adds/g)).toHaveLength(1);
    expect(free).not.toMatch(/last reminder/);
    const last = digest("Juniper", "juniper.myshopify.com", [item({ stage: 1, hoursLeft: 10 })], PLANS.free).text;
    expect(last).toContain("This is the last reminder before the deadline.");
  });
});

describe("alert stages per plan", () => {
  it("Free gets the arrival and the last day, not the 7- and 3-day reminders", () => {
    const free = PLANS.free;
    expect(planAlertStage(free, STAGE_NEW, null)).toBe(STAGE_NEW);
    expect(planAlertStage(free, 7, STAGE_NEW)).toBeNull();
    expect(planAlertStage(free, 3, STAGE_NEW)).toBeNull();
    expect(planAlertStage(free, 1, STAGE_NEW)).toBe(1);
    expect(planAlertStage(free, 1, 1)).toBeNull();
    // First seen with 3 days left: that's its arrival email; the last day still follows.
    expect(planAlertStage(free, 3, null)).toBe(3);
    expect(planAlertStage(free, 1, 3)).toBe(1);
    // Downgraded after the 7-day reminder: next is the last day.
    expect(planAlertStage(free, 3, 7)).toBeNull();
    expect(planAlertStage(free, null, null)).toBeNull();
  });

  it("Growth and Pro get every stage, as before", () => {
    for (const plan of [PLANS.growth, PLANS.pro]) {
      for (const [stage, last] of [[STAGE_NEW, null], [7, STAGE_NEW], [3, 7], [1, 3], [3, STAGE_NEW], [7, 7], [1, 1]] as const) {
        expect(planAlertStage(plan, stage, last), `${stage} after ${last}`).toBe(needsAlert(stage, last) ? stage : null);
      }
    }
  });
});

describe("html version", () => {
  it("escapes the text and links https URLs", () => {
    const html = textToHtml('Hi <b>Shop</b> & "Co",\n\nOpen: https://x.myshopify.com/admin/apps/k/app/settings.\nNext line');
    expect(html).toContain("Hi &lt;b&gt;Shop&lt;/b&gt; &amp; &quot;Co&quot;,");
    expect(html).toContain('<a href="https://x.myshopify.com/admin/apps/k/app/settings">https://x.myshopify.com/admin/apps/k/app/settings</a>.<br>');
    expect(html.match(/<p /g)).toHaveLength(2);
    expect(textToHtml('see "https://a.example/x"')).toContain('<a href="https://a.example/x">https://a.example/x</a>&quot;');
    expect(textToHtml("javascript:alert(1) http://plain.example")).not.toContain("<a ");
  });
});
