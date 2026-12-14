// Outcome email text: wins say how much came back, losses say what the bank
// decided, what the evidence lacked and one thing for next time, never blame.
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  evidenceGaps,
  outcomeEmail,
  outcomeIdempotencyKey,
  preventionTip,
  type OutcomeFacts,
  type OutcomeItem,
} from "../../app/lib/alerts/outcome.server";
import type { EvidenceItem } from "../../app/lib/disputes/types";

// Links to a dispute need the app's client id, as in production.
beforeAll(() => {
  process.env.SHOPIFY_API_KEY = "test-client-id";
});
afterAll(() => {
  delete process.env.SHOPIFY_API_KEY;
});

const facts: OutcomeFacts = { currencyCode: "USD", yearCents: 52_000, yearOther: [], year: 2026, reviewUrl: null };

const won: OutcomeItem = {
  id: "d-won",
  status: "WON",
  orderName: "#1041",
  reason: "FRAUDULENT",
  amountCents: 12_900,
  currencyCode: "USD",
  finalizedOn: new Date("2026-12-08T12:00:00Z"),
  answered: true,
  viaStorePilot: true,
  gaps: [],
};
const lost: OutcomeItem = {
  id: "d-lost",
  status: "LOST",
  orderName: "#1050",
  reason: "PRODUCT_NOT_RECEIVED",
  amountCents: 8_000,
  currencyCode: "USD",
  finalizedOn: new Date("2026-12-09T12:00:00Z"),
  answered: true,
  gaps: [
    { key: "delivery", label: "Delivery confirmation", status: "missing" },
    { key: "refund_policy", label: "Refund policy", status: "weak" },
  ],
};

it("a single win names the order and amount, and the year's total", () => {
  const { subject, text } = outcomeEmail("Juniper", "j.myshopify.com", [won], facts);
  expect(subject).toBe("You won $129.00 back on order #1041");
  expect(text).toContain("You won $129.00 back on order #1041");
  expect(text).toContain("Recovered with StorePilot in 2026 so far: $520.00.");
  expect(text).not.toMatch(/review/i);
  expect(text).toMatch(/turn these emails off in StorePilot settings: https:\/\//);
});

it("asks for a review only on a win and only when the App Store link is set", () => {
  const url = "https://apps.shopify.com/storepilot";
  expect(outcomeEmail("J", "j.myshopify.com", [won], { ...facts, reviewUrl: url }).text).toContain(`review on the Shopify App Store helps other merchants find it: ${url}`);
  expect(outcomeEmail("J", "j.myshopify.com", [lost], { ...facts, reviewUrl: url }).text).not.toContain(url);
});

it("a win StorePilot didn't submit isn't 'with StorePilot' and gets no review ask", () => {
  const url = "https://apps.shopify.com/storepilot";
  const elsewhere = { ...won, viaStorePilot: false };
  const { text } = outcomeEmail("J", "j.myshopify.com", [elsewhere], { ...facts, yearCents: 0, reviewUrl: url });
  expect(text).toContain("You won $129.00 back on order #1041");
  expect(text).not.toContain("with StorePilot");
  expect(text).not.toContain(url);
});

it("a loss says what the bank decided, what was missing and what to do next time", () => {
  const { subject, text } = outcomeEmail("J", "j.myshopify.com", [lost], facts);
  expect(subject).toBe("The bank decided the dispute on order #1050");
  expect(text).toContain("The bank decided for the cardholder on Dec 9, 2026, so $80.00 stays with them.");
  expect(text).toContain("Weak or missing in the evidence: Delivery confirmation (missing), Refund policy (weak).");
  expect(text).toMatch(/Next time: Ship with tracking/);
  expect(text).not.toContain("Recovered with StorePilot");
  // Never blame the merchant.
  expect(text).not.toMatch(/your fault|you failed|you should have|you forgot/i);
});

it("puts wins and losses in one digest", () => {
  const { subject, text } = outcomeEmail("J", "j.myshopify.com", [lost, won], facts);
  expect(subject).toBe("Dispute results: $129.00 won back, 1 dispute lost");
  expect(text.indexOf("Won:")).toBeLessThan(text.indexOf("Lost:"));
  expect(text).toContain("/disputes/d-won");
  expect(text).toContain("/disputes/d-lost");
});

it("words several wins and several losses", () => {
  const won2 = { ...won, id: "w2", orderName: "#1060", amountCents: 1_000 };
  expect(outcomeEmail("J", "j", [won, won2], facts).subject).toBe("You won 2 disputes: $139.00 back");
  expect(outcomeEmail("J", "j", [lost, { ...lost, id: "l2" }], facts).subject).toBe("The bank decided 2 disputes");
});

it("an unanswered loss says no response reached the bank, and the tip is about deadlines", () => {
  const item = { ...lost, answered: false };
  const { text } = outcomeEmail("J", "j", [item], facts);
  expect(text).toMatch(/No response reached the bank before the deadline/);
  expect(preventionTip(item)).toMatch(/Answer before the deadline/);
});

it("falls back to a general tip when nothing in the checklist has one", () => {
  expect(preventionTip({ answered: true, gaps: [] })).toMatch(/Banks don't always say why/);
  expect(preventionTip({ answered: true, gaps: [{ key: "unknown", label: "X", status: "weak" }] })).toMatch(/Banks don't always say why/);
});

it("picks the heaviest weak or missing items, at most three", () => {
  const item = (key: string, status: EvidenceItem["status"], weight: number): EvidenceItem => ({ key, label: key, status, detail: "", weight });
  const gaps = evidenceGaps([
    item("ip", "missing", 5),
    item("delivery", "missing", 30),
    item("avs", "strong", 20),
    item("tracking", "weak", 15),
    item("history", "weak", 10),
  ]);
  expect(gaps.map((g) => g.key)).toEqual(["delivery", "tracking", "history"]);
  expect(evidenceGaps(null)).toEqual([]);
});

it("keeps the idempotency key stable for the same disputes and address", () => {
  const a = outcomeIdempotencyKey("shop1", ["b", "a"], "Owner@Example.com ");
  expect(a).toMatch(/^outcome\/shop1\/[0-9a-f]{32}$/);
  expect(outcomeIdempotencyKey("shop1", ["a", "b"], "owner@example.com")).toBe(a);
  expect(outcomeIdempotencyKey("shop1", ["a"], "owner@example.com")).not.toBe(a);
  expect(outcomeIdempotencyKey("shop1", ["a", "b"], "other@example.com")).not.toBe(a);
});

it("dates decisions in the shop's zone", () => {
  // Dec 9, 03:00 UTC is still Dec 8 in Los Angeles.
  const late = { ...won, finalizedOn: new Date("2026-12-09T03:00:00Z") };
  expect(outcomeEmail("J", "j.myshopify.com", [late], { ...facts, zone: "America/Los_Angeles" }).text).toContain("decided Dec 8, 2026.");
  expect(outcomeEmail("J", "j.myshopify.com", [late], facts).text).toContain("decided Dec 9, 2026.");
});
