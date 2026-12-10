import { describe, expect, it } from "vitest";
import { checklistFor, scoreChecklist } from "../../app/lib/disputes/evidence";
import { DISPUTE_REASONS } from "../../app/lib/disputes/types";
import {
  decide,
  DEFAULT_MIN_FIGHT_CENTS,
  FIGHT_DEFAULTS,
  fightParams,
  KEY_COPY,
  ORDER_KINDS,
  parseFightParams,
  questionsFor,
  snapshotFor,
  type FightInput,
} from "../../app/lib/should-i-fight";

const input = (over: Partial<FightInput>): FightInput => ({ ...FIGHT_DEFAULTS, ...over });
const allChoices = (i: FightInput) => questionsFor(i.reason, i.order).filter((q) => q.choice && !q.extra).map((q) => q.key);

describe("stays in sync with the app's evidence scoring", () => {
  it("describes every evidence key the real checklist can return, for every reason and order kind", () => {
    for (const reason of DISPUTE_REASONS) {
      for (const { value: order } of ORDER_KINDS) {
        for (const q of questionsFor(reason, order)) {
          expect(KEY_COPY[q.key], `${reason}/${order}: ${q.key}`).toBeDefined();
          expect(KEY_COPY[q.key].howTo.length).toBeGreaterThan(20);
        }
      }
    }
  });

  it("asks about exactly the items checklistFor scores, with its weights", () => {
    for (const reason of DISPUTE_REASONS) {
      for (const { value: order } of ORDER_KINDS) {
        const { dispute, snapshot } = snapshotFor(input({ reason, order }));
        const real = checklistFor(dispute, snapshot, { now: new Date("2026-12-01T12:00:00Z") });
        const base = questionsFor(reason, order).filter((q) => !q.extra);
        expect(base.map((q) => [q.key, q.weight]), `${reason}/${order}`).toEqual(real.map((i) => [i.key, i.weight]));
      }
    }
  });

  it("ticking an item makes the real check stronger, never weaker", () => {
    const rank = { missing: 0, weak: 1, strong: 2 } as const;
    for (const reason of DISPUTE_REASONS) {
      for (const { value: order } of ORDER_KINDS) {
        for (const q of questionsFor(reason, order).filter((x) => x.choice)) {
          const without = decide(input({ reason, order, have: [] })).items.find((i) => i.key === q.key);
          const withIt = decide(input({ reason, order, have: [q.key] })).items.find((i) => i.key === q.key);
          if (!withIt) {
            // A full refund isn't a scored item for most reasons; it changes the verdict instead.
            expect(q.key, `${reason}/${order}`).toBe("refund");
            expect(decide(input({ reason, order, have: [q.key] })).recommendation).toBe("FIGHT");
            continue;
          }
          expect(rank[withIt!.status]).toBeGreaterThanOrEqual(without ? rank[without.status] : 0);
        }
      }
    }
  });

  it("scores with the app's own scoring", () => {
    const i = input({ reason: "PRODUCT_NOT_RECEIVED", have: ["delivery", "tracking"] });
    const { dispute, snapshot } = snapshotFor(i);
    const real = scoreChecklist(checklistFor(dispute, snapshot, { now: new Date("2026-12-01T12:00:00Z") }));
    expect(decide(i).score).toBe(real);
  });
});

describe("verdicts", () => {
  it("says fight when everything a not-received dispute needs is there", () => {
    const i = input({ reason: "PRODUCT_NOT_RECEIVED", amount: 120 });
    const r = decide({ ...i, have: allChoices(i) });
    expect(r.score).toBe(100);
    expect(r.recommendation).toBe("FIGHT");
    expect(r.gaps).toEqual([]);
  });

  it("says accept for a fraud claim with no payment checks or delivery", () => {
    const r = decide(input({ reason: "FRAUDULENT", amount: 120 }));
    expect(r.recommendation).toBe("ACCEPT");
    expect(r.gaps.map((g) => g.key)).toEqual(expect.arrayContaining(["avs", "cvv", "delivery"]));
    // Heaviest first.
    expect(r.gaps[0].weight).toBeGreaterThanOrEqual(r.gaps[r.gaps.length - 1].weight);
  });

  it("accepts a small dispute that isn't a clear win, but fights a clear one", () => {
    const amount = DEFAULT_MIN_FIGHT_CENTS / 100 - 5;
    const mid = decide(input({ reason: "PRODUCT_NOT_RECEIVED", amount, have: ["delivery", "tracking", "address_match"] }));
    expect(mid.score).toBeGreaterThanOrEqual(65);
    expect(mid.score).toBeLessThan(80);
    expect(mid.recommendation).toBe("ACCEPT");
    expect(mid.small).toBe(true);
    expect(mid.reasons.join(" ")).toMatch(/minimum/);

    const i = input({ reason: "PRODUCT_NOT_RECEIVED", amount });
    expect(decide({ ...i, have: allChoices(i) }).recommendation).toBe("FIGHT");
  });

  it("always fights when the order was already refunded in full", () => {
    const r = decide(input({ reason: "PRODUCT_UNACCEPTABLE", amount: 10, have: ["refund"] }));
    expect(r.recommendation).toBe("FIGHT");
    expect(r.reasons[0]).toMatch(/paid twice/);
  });

  it("accepts a not-received dispute on an order that never shipped", () => {
    const r = decide(input({ reason: "PRODUCT_NOT_RECEIVED", order: "not_shipped", have: ["shipping_policy"] }));
    expect(r.recommendation).toBe("ACCEPT");
    expect(questionsFor("PRODUCT_NOT_RECEIVED", "not_shipped").find((q) => q.key === "delivery")?.choice).toBe(false);
  });

  it("never says accept for an inquiry", () => {
    expect(decide(input({ reason: "FRAUDULENT", inquiry: true })).recommendation).toBe("REVIEW");
  });

  it("uses the digital checklist for digital orders", () => {
    const keys = questionsFor("PRODUCT_NOT_RECEIVED", "digital").map((q) => q.key);
    expect(keys).toContain("digital_delivery");
    expect(keys).not.toContain("tracking");
  });
});

describe("URL params", () => {
  it("round-trip, and drop evidence keys that don't apply to the reason", () => {
    const i = input({ reason: "FRAUDULENT", inquiry: true, amount: 42.5, currency: "EUR", have: ["avs", "cvv"] });
    expect(parseFightParams(fightParams(i))).toEqual(i);
    const p = new URLSearchParams("reason=fraudulent&have=avs&have=shipping_policy&have=nonsense&currency=XXX&order=nope");
    const parsed = parseFightParams(p);
    expect(parsed.reason).toBe("FRAUDULENT");
    expect(parsed.have).toEqual(["avs"]);
    expect(parsed.currency).toBe("USD");
    expect(parsed.order).toBe("shipped");
  });

  it("fall back to defaults on junk", () => {
    const parsed = parseFightParams(new URLSearchParams("reason=<script>&amount=abc"));
    expect(parsed.reason).toBe(FIGHT_DEFAULTS.reason);
    expect(parsed.amount).toBe(FIGHT_DEFAULTS.amount);
  });
});
