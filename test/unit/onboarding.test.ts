import { describe, expect, it } from "vitest";
import {
  inboxBanner,
  pickMostUrgent,
  REVIEW_INTERVAL_DAYS,
  setupGuide,
  shouldAskForReview,
  type SetupInput,
  type UrgentCandidate,
} from "../../app/lib/onboarding";

const fresh: SetupInput = {
  lastSyncedAt: null,
  supportEmail: null,
  refundPolicy: null,
  shippingPolicy: null,
  plan: "free",
  setupDismissedAt: null,
};

const synced = { ...fresh, lastSyncedAt: "2026-11-26T00:00:00Z" };
const urgent = { id: "d1", orderName: "#1044" };

describe("setup guide", () => {
  it("starts with nothing done and shows itself", () => {
    const g = setupGuide(fresh, "/app");
    expect(g.visible).toBe(true);
    expect(g.completed).toBe(0);
    expect(g.steps.map((s) => s.id)).toEqual(["sync", "contact", "policies", "plan"]);
    expect(g.steps[0]).toMatchObject({ intent: "sync", href: null });
    expect(g.steps[1].href).toBe("/app/settings");
  });

  it("links steps under the route base so the demo stays in the demo", () => {
    const g = setupGuide(fresh, "/demo");
    expect(g.steps.find((s) => s.id === "plan")?.href).toBe("/demo/billing");
  });

  it("needs a refund policy, and ignores whitespace-only values", () => {
    const g = setupGuide({ ...fresh, refundPolicy: "  ", shippingPolicy: "s", supportEmail: " " }, "/app");
    expect(g.steps.find((s) => s.id === "policies")?.done).toBe(false);
    expect(g.steps.find((s) => s.id === "contact")?.done).toBe(false);
  });

  it("finishes for a store with no shipping policy (digital goods)", () => {
    const g = setupGuide({ ...synced, supportEmail: "a@b.co", refundPolicy: "30 days", shippingPolicy: null }, "/app");
    expect(g.steps.find((s) => s.id === "policies")?.done).toBe(true);
    expect(g.visible).toBe(false);
  });

  it("hides once the required steps are done, even on the free plan, and counts only those", () => {
    const g = setupGuide({ ...synced, supportEmail: "a@b.co", refundPolicy: "r", shippingPolicy: "s" }, "/app");
    expect(g.completed).toBe(3);
    expect(g.total).toBe(3);
    expect(g.visible).toBe(false);
  });

  it("stays hidden after the merchant dismisses it, and can be brought back while steps remain", () => {
    const g = setupGuide({ ...fresh, setupDismissedAt: "2026-11-26T00:00:00Z" }, "/app");
    expect(g.visible).toBe(false);
    expect(g.restorable).toBe(true);
  });

  it("offers no way back once the required steps are done", () => {
    const done = { ...fresh, lastSyncedAt: "x", supportEmail: "a@b.co", refundPolicy: "r", shippingPolicy: "s" };
    expect(setupGuide(done, "/app").restorable).toBe(false);
    expect(setupGuide({ ...done, setupDismissedAt: "2026-11-26T00:00:00Z" }, "/app").restorable).toBe(false);
  });

  it("moves the import after the other steps once it has run", () => {
    expect(setupGuide(synced, "/app").steps.map((s) => s.id)).toEqual(["contact", "policies", "sync", "plan"]);
  });
});

describe("setup guide: answering the first dispute", () => {
  it("leads with the most urgent open dispute, linked under the base", () => {
    const g = setupGuide({ ...synced, firstDispute: urgent, submittedCount: 0 }, "/demo");
    expect(g.steps.map((s) => s.id)).toEqual(["answer", "contact", "policies", "sync", "plan"]);
    expect(g.steps[0]).toMatchObject({ done: false, href: "/demo/disputes/d1" });
    expect(g.steps[0].description).toContain("#1044");
  });

  it("puts answering before the import even when the import hasn't run (a webhook brought the dispute)", () => {
    const g = setupGuide({ ...fresh, firstDispute: urgent }, "/app");
    expect(g.steps[0].id).toBe("answer");
    expect(g.steps.findIndex((s) => s.id === "sync")).toBeGreaterThan(0);
  });

  it("is done once any response has been submitted, and then counts toward hiding the guide", () => {
    const setUp = { ...synced, supportEmail: "a@b.co", refundPolicy: "r", shippingPolicy: "s" };
    const open = setupGuide({ ...setUp, firstDispute: urgent, submittedCount: 0 }, "/app");
    expect(open.visible).toBe(true);
    const answered = setupGuide({ ...setUp, firstDispute: urgent, submittedCount: 1 }, "/app");
    expect(answered.steps[0]).toMatchObject({ id: "answer", done: true });
    expect(answered.visible).toBe(false);
  });

  it("keeps the done step after the last open dispute is answered", () => {
    const g = setupGuide({ ...synced, firstDispute: null, submittedCount: 2 }, "/app");
    expect(g.steps[0]).toMatchObject({ id: "answer", done: true });
  });

  it("has no answer step when nothing is open and nothing was ever submitted", () => {
    const g = setupGuide({ ...synced, firstDispute: null, submittedCount: 0 }, "/app");
    expect(g.steps.some((s) => s.id === "answer")).toBe(false);
  });
});

describe("setup guide: support email prefill", () => {
  it("offers the shop's own email in one click when none is set", () => {
    const step = setupGuide({ ...synced, shopEmail: " owner@shop.example " }, "/app").steps.find((s) => s.id === "contact")!;
    expect(step).toMatchObject({ intent: "use_shop_email", href: null, cta: "Use owner@shop.example" });
    expect(step.alt).toEqual({ href: "/app/settings", label: "Use another address" });
  });

  it("links to settings when the shop email is missing or not an address", () => {
    for (const shopEmail of [null, "", "not an email"]) {
      const step = setupGuide({ ...synced, shopEmail }, "/app").steps.find((s) => s.id === "contact")!;
      expect(step).toMatchObject({ href: "/app/settings", cta: "Add email" });
      expect(step.intent).toBeUndefined();
    }
  });

  it("offers nothing once a support email is set", () => {
    const step = setupGuide({ ...synced, supportEmail: "help@x.co", shopEmail: "owner@x.co" }, "/app").steps.find(
      (s) => s.id === "contact",
    )!;
    expect(step.done).toBe(true);
    expect(step.intent).toBeUndefined();
  });
});

describe("the dispute to answer first", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
  const row = (id: string, o: Partial<UrgentCandidate> = {}): UrgentCandidate & { id: string } => ({
    id,
    status: "NEEDS_RESPONSE",
    evidenceDueBy: inHours(100),
    evidenceSentOn: null,
    redactedAt: null,
    decision: null,
    amountCents: 1000,
    ...o,
  });

  it("picks the nearest deadline", () => {
    const rows = [row("later", { evidenceDueBy: inHours(200) }), row("soon", { evidenceDueBy: inHours(30) }), row("mid")];
    expect(pickMostUrgent(rows, now)?.id).toBe("soon");
  });

  it("breaks a tie (same hour left) with the larger amount", () => {
    const rows = [
      row("small", { evidenceDueBy: inHours(48.2), amountCents: 500 }),
      row("big", { evidenceDueBy: inHours(48.7), amountCents: 90000 }),
    ];
    expect(pickMostUrgent(rows, now)?.id).toBe("big");
  });

  it("skips past deadlines, accepted, submitted, erased and closed disputes", () => {
    const rows = [
      row("past", { evidenceDueBy: inHours(-1) }),
      row("accepted", { evidenceDueBy: inHours(2), decision: "ACCEPT" }),
      row("sent", { evidenceDueBy: inHours(2), evidenceSentOn: now.toISOString() }),
      row("erased", { evidenceDueBy: inHours(2), redactedAt: now.toISOString() }),
      row("won", { evidenceDueBy: inHours(2), status: "WON" }),
      row("fighting", { evidenceDueBy: inHours(90), decision: "FIGHT" }),
    ];
    expect(pickMostUrgent(rows, now)?.id).toBe("fighting");
  });

  it("puts a dispute with no deadline after every dated one, and returns null when nothing is answerable", () => {
    expect(pickMostUrgent([row("none", { evidenceDueBy: null, amountCents: 99999 }), row("dated", { evidenceDueBy: inHours(500) })], now)?.id).toBe(
      "dated",
    );
    expect(pickMostUrgent([row("none", { evidenceDueBy: null })], now)?.id).toBe("none");
    expect(pickMostUrgent([row("past", { evidenceDueBy: inHours(-5) })], now)).toBeNull();
    expect(pickMostUrgent([], now)).toBeNull();
  });
});

describe("the one inbox banner", () => {
  const none = { open: 3, overdue: 0, dueToday: 0, dueSoon: 0, unanswered: 0 };
  it("shows the most important message only", () => {
    expect(inboxBanner({ ...none, dueToday: 1, dueSoon: 2, overdue: 1, unanswered: 4 })).toBe("dueToday");
    expect(inboxBanner({ ...none, dueSoon: 2, overdue: 1, unanswered: 4 })).toBe("dueSoon");
    expect(inboxBanner({ ...none, overdue: 1, unanswered: 4 })).toBe("overdue");
    expect(inboxBanner({ ...none, unanswered: 4 })).toBe("unanswered");
    expect(inboxBanner(none)).toBeNull();
  });

  it("doesn't dwell on past losses when nothing is open", () => {
    expect(inboxBanner({ ...none, open: 0, unanswered: 4 })).toBeNull();
  });
});

describe("review request timing", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
  const ask = (o: { won?: number; submitted?: number; reviewRequestedAt?: string | null; isDemo?: boolean }) =>
    shouldAskForReview({ won: 0, submitted: 0, reviewRequestedAt: null, isDemo: false, ...o }, now);

  it("asks after the first won dispute", () => {
    expect(ask({})).toBe(false);
    expect(ask({ won: 1 })).toBe(true);
  });

  it("asks after the second submitted response, not the first", () => {
    expect(ask({ submitted: 1 })).toBe(false);
    expect(ask({ submitted: 2 })).toBe(true);
  });

  it("never asks in the demo", () => {
    expect(ask({ won: 3, submitted: 5, isDemo: true })).toBe(false);
  });

  it(`asks at most every ${REVIEW_INTERVAL_DAYS} days`, () => {
    expect(ask({ submitted: 2, reviewRequestedAt: daysAgo(30) })).toBe(false);
    expect(ask({ won: 1, reviewRequestedAt: daysAgo(REVIEW_INTERVAL_DAYS - 1) })).toBe(false);
    expect(ask({ submitted: 2, reviewRequestedAt: daysAgo(REVIEW_INTERVAL_DAYS) })).toBe(true);
  });
});
