// The free trial is once per store, and the Plans page reports what happened
// after Shopify's approval page.
import { beforeEach, describe, expect, it } from "vitest";
import { firstPaidAt, planChangeNotice, setPlan, trialDaysLeft } from "../../app/lib/billing/billing.server";
import { PLAN_GROWTH } from "../../app/lib/billing/plan-names";
import { packsLine } from "../../app/components/PlansView";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-14T12:00:00Z");

describe("trialDaysLeft", () => {
  it("gives the full trial once, then only what's left, then none", () => {
    expect(trialDaysLeft(null, now)).toBe(7);
    expect(trialDaysLeft(new Date(now.getTime() - 2.5 * DAY), now)).toBe(4);
    expect(trialDaysLeft(new Date(now.getTime() - 30 * DAY), now)).toBe(0);
  });
});

describe("firstPaidAt", () => {
  const history = (nodes: Array<{ name: string; status: string; createdAt: string }>): AdminClient => ({
    graphql: async <T,>() => ({ currentAppInstallation: { allSubscriptions: { nodes } } }) as T,
  });

  it("knows a store that was on a paid plan, from our own plan changes (survives a reinstall)", async () => {
    const ctx = await makeStore();
    expect(await firstPaidAt(ctx.shop, null)).toBeNull();
    const paid = await setPlan(ctx.shop, "growth");
    await setPlan(paid, "free");
    expect(await firstPaidAt(ctx.shop, null)).toBeInstanceOf(Date);
  });

  it("reads older activity rows without meta", async () => {
    const ctx = await makeStore();
    await prisma.activity.create({ data: { shopId: ctx.shop.id, kind: "plan_changed", message: "Plan changed from Free to Pro." } });
    expect(await firstPaidAt(ctx.shop, null)).toBeInstanceOf(Date);
  });

  it("counts Shopify subscriptions that ran, not ones the merchant never approved", async () => {
    const ctx = await makeStore();
    const at = "2026-12-01T00:00:00Z";
    expect(await firstPaidAt(ctx.shop, history([{ name: PLAN_GROWTH, status: "DECLINED", createdAt: at }, { name: PLAN_GROWTH, status: "EXPIRED", createdAt: at }]))).toBeNull();
    expect(await firstPaidAt(ctx.shop, history([{ name: PLAN_GROWTH, status: "CANCELLED", createdAt: at }]))).toEqual(new Date(at));
  });

  it("falls back to activity when Shopify can't be read", async () => {
    const ctx = await makeStore();
    const failing: AdminClient = {
      graphql: async () => {
        throw new Error("Throttled");
      },
    };
    expect(await firstPaidAt(ctx.shop, failing)).toBeNull();
  });
});

describe("planChangeNotice", () => {
  it("confirms the plan with the trial end, or says it wasn't approved", () => {
    const sub = { id: "s1", name: PLAN_GROWTH, status: "ACTIVE", trialDays: 7, createdAt: "2026-12-14T10:00:00Z" };
    expect(planChangeNotice("growth", "growth", [sub], null, now)).toEqual({
      tone: "success",
      text: "You're on Growth. Your free trial runs until Dec 21, 2026; Shopify bills you from then.",
    });
    expect(planChangeNotice("growth", "growth", [{ ...sub, trialDays: 0 }], null, now)?.text).toBe("You're on Growth.");
    expect(planChangeNotice("pro", "free", [], null, now)).toMatchObject({ tone: "warning" });
    expect(planChangeNotice(null, "free", [], null, now)).toBeNull();
    expect(planChangeNotice("toString", "free", [], null, now)).toBeNull();
  });
});

describe("packsLine", () => {
  it("shows the limit, what's left and the UTC reset date", () => {
    expect(packsLine("free", 2, now)).toBe("2 of 3 evidence packs used this month, 1 left. The allowance resets on January 1 (UTC).");
    expect(packsLine("free", 5, now)).toContain("0 left");
    expect(packsLine("pro", 12, now)).toBe("12 evidence packs built this month. Pro has no monthly limit.");
  });
});
