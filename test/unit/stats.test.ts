import { describe, expect, it } from "vitest";
import {
  BENCHMARK_MIN_DECIDED,
  BENCHMARK_MIN_SHOPS,
  benchmarkLines,
  crossStoreRate,
  lastMonths,
  monthLabel,
  outcomesByMonth,
  outcomesByReason,
  reasonHistory,
  type DisputeBenchmark,
  type HistoryRow,
  type OutcomeRow,
  type StoreOutcomeCount,
} from "../../app/lib/disputes/stats";

const now = new Date("2026-12-03T12:00:00Z");
const row = (over: Partial<OutcomeRow>): OutcomeRow => ({
  status: "NEEDS_RESPONSE",
  reason: "FRAUDULENT",
  amountCents: 1000,
  initiatedAt: "2026-12-01T00:00:00Z",
  finalizedOn: null,
  // Answered unless a test says otherwise.
  evidenceSentOn: "2026-11-01T00:00:00Z",
  ...over,
});

describe("lastMonths", () => {
  it("lists calendar months oldest first, across a year boundary", () => {
    expect(lastMonths(3, new Date("2026-02-15T00:00:00Z"))).toEqual(["2025-12", "2026-01", "2026-02"]);
    expect(lastMonths(1, now)).toEqual(["2026-12"]);
  });
});

describe("outcomesByMonth", () => {
  it("counts outcomes in the month they closed and openings in the month they opened", () => {
    const rows = [
      row({ status: "WON", amountCents: 5000, initiatedAt: "2026-09-10T00:00:00Z", finalizedOn: "2026-11-02T00:00:00Z" }),
      row({ status: "LOST", amountCents: 2000, initiatedAt: "2026-10-10T00:00:00Z", finalizedOn: "2026-11-20T00:00:00Z" }),
      row({ status: "WON", amountCents: 3000, initiatedAt: "2026-10-01T00:00:00Z", finalizedOn: "2026-10-30T23:59:00Z" }),
      row({ status: "LOST", amountCents: 700, initiatedAt: "2026-12-01T00:00:00Z", finalizedOn: null }),
      row({ status: "UNDER_REVIEW", initiatedAt: "2026-12-02T00:00:00Z" }),
      row({ status: "WON", initiatedAt: "2025-01-01T00:00:00Z", finalizedOn: "2025-02-01T00:00:00Z" }), // too old
    ];
    const m = outcomesByMonth(rows, 3, now);
    expect(m.map((b) => b.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(m[0]).toMatchObject({ opened: 2, won: 1, lost: 0, recoveredCents: 3000, winRate: 100 });
    expect(m[1]).toMatchObject({ opened: 0, won: 1, lost: 1, recoveredCents: 5000, lostCents: 2000, winRate: 50 });
    expect(m[2]).toMatchObject({ opened: 2, won: 0, lost: 1, lostCents: 700, winRate: 0 });
  });
  it("keeps empty months with no win rate", () => {
    const m = outcomesByMonth([], 2, now);
    expect(m).toEqual([
      { month: "2026-11", opened: 0, won: 0, lost: 0, unanswered: 0, recoveredCents: 0, lostCents: 0, recoveredOther: [], lostOther: [], winRate: null },
      { month: "2026-12", opened: 0, won: 0, lost: 0, unanswered: 0, recoveredCents: 0, lostCents: 0, recoveredOther: [], lostOther: [], winRate: null },
    ]);
  });
});

describe("outcomesByReason", () => {
  it("groups by reason, most disputes first, with win rates", () => {
    const r = outcomesByReason([
      row({ reason: "PRODUCT_NOT_RECEIVED", status: "WON", amountCents: 100 }),
      row({ reason: "PRODUCT_NOT_RECEIVED", status: "WON", amountCents: 200 }),
      row({ reason: "PRODUCT_NOT_RECEIVED", status: "LOST", amountCents: 50 }),
      row({ reason: "FRAUDULENT", status: "LOST" }),
      row({ reason: "FRAUDULENT", status: "NEEDS_RESPONSE" }),
      row({ reason: "DUPLICATE", status: "ACCEPTED" }),
    ]);
    expect(r.map((b) => b.reason)).toEqual(["PRODUCT_NOT_RECEIVED", "FRAUDULENT", "DUPLICATE"]);
    expect(r[0]).toMatchObject({ total: 3, won: 2, lost: 1, recoveredCents: 300, lostCents: 50, winRate: 67 });
    expect(r[1]).toMatchObject({ total: 2, won: 0, lost: 1, winRate: 0 });
    expect(r[2]).toMatchObject({ total: 1, won: 0, lost: 0, winRate: null });
  });
});

it("leaves disputes nobody answered out of won, lost and the win rate, like the dispute page benchmark", () => {
  const rows = [
    row({ reason: "FRAUDULENT", status: "WON", finalizedOn: "2026-12-02T00:00:00Z" }),
    row({ reason: "FRAUDULENT", status: "WON", finalizedOn: "2026-12-02T00:00:00Z" }),
    // Shopify closes a deliberately accepted dispute as LOST too.
    row({ status: "LOST", decision: "ACCEPT", evidenceSentOn: null, finalizedOn: "2026-12-02T00:00:00Z" }),
    ...Array.from({ length: 6 }, () => row({ reason: "FRAUDULENT", status: "LOST", evidenceSentOn: null, finalizedOn: "2026-12-02T00:00:00Z" })),
  ];
  const [fraud] = outcomesByReason(rows);
  expect(fraud).toMatchObject({ total: 9, won: 2, lost: 0, unanswered: 6, lostCents: 7000, winRate: 100 });
  expect(reasonHistory(rows, "FRAUDULENT").winRate).toBe(fraud.winRate);
  expect(outcomesByMonth(rows, 1, now)[0]).toMatchObject({ won: 2, lost: 0, unanswered: 6, winRate: 100 });
});

it("labels months", () => {
  expect(monthLabel("2026-11")).toBe("Nov 2026");
});

describe("mixed currencies", () => {
  it("sums only the shop's currency and keeps others apart, per currency", () => {
    const rows = [
      row({ status: "WON", amountCents: 5000, currencyCode: "USD", finalizedOn: "2026-12-02T00:00:00Z" }),
      row({ status: "WON", amountCents: 9000, currencyCode: "EUR", finalizedOn: "2026-12-02T00:00:00Z" }),
      row({ status: "WON", amountCents: 5000, currencyCode: "eur", finalizedOn: "2026-12-02T00:00:00Z" }),
      row({ status: "WON", amountCents: 2000, currencyCode: "GBP", finalizedOn: "2026-12-02T00:00:00Z" }),
      row({ status: "LOST", amountCents: 700, currencyCode: "CAD", finalizedOn: "2026-12-02T00:00:00Z" }),
      row({ status: "LOST", amountCents: 300, currencyCode: null, finalizedOn: "2026-12-02T00:00:00Z" }),
    ];
    const [dec] = outcomesByMonth(rows, 1, now, "USD");
    expect(dec).toMatchObject({ won: 4, lost: 2, winRate: 67, recoveredCents: 5000, lostCents: 300 });
    expect(dec.recoveredOther).toEqual([
      { currencyCode: "EUR", count: 2, cents: 14000 },
      { currencyCode: "GBP", count: 1, cents: 2000 },
    ]);
    expect(dec.lostOther).toEqual([{ currencyCode: "CAD", count: 1, cents: 700 }]);

    const [fraud] = outcomesByReason(rows, "USD");
    expect(fraud.recoveredCents).toBe(5000);
    expect(fraud.recoveredOther.map((o) => o.currencyCode)).toEqual(["EUR", "GBP"]);
  });

  it("without a shop currency, counts every amount as the shop's (old behaviour)", () => {
    const [dec] = outcomesByMonth(
      [row({ status: "WON", amountCents: 100, currencyCode: "EUR", finalizedOn: "2026-12-02T00:00:00Z" })],
      1,
      now,
    );
    expect(dec.recoveredCents).toBe(100);
    expect(dec.recoveredOther).toEqual([]);
  });
});

describe("reasonHistory", () => {
  const sent = "2026-11-01T00:00:00Z";
  const delivered = (status: string) => ({ key: "delivery_confirmation", label: "Delivery confirmation", status });
  const avs = (status: string) => ({ key: "avs", label: "Address verification (AVS)", status });
  const h = (over: Partial<HistoryRow>): HistoryRow => ({ ...row({ reason: "PRODUCT_NOT_RECEIVED" }), evidenceSentOn: sent, ...over });

  it("counts answered, won, lost and pending for one reason only", () => {
    const r = reasonHistory(
      [
        h({ status: "WON", amountCents: 100 }),
        h({ status: "WON", amountCents: 200 }),
        h({ status: "LOST" }),
        h({ status: "UNDER_REVIEW" }),
        h({ status: "LOST", evidenceSentOn: null }), // not answered
        h({ status: "LOST", evidenceSentOn: null, decision: "ACCEPT" }), // accepted on purpose: not "didn't answer"
        h({ status: "NEEDS_RESPONSE", evidenceSentOn: null }), // not answered, open
        h({ status: "WON", reason: "FRAUDULENT" }), // other reason
      ],
      "PRODUCT_NOT_RECEIVED",
      "USD",
    );
    expect(r).toMatchObject({ answered: 4, won: 2, lost: 1, pending: 1, winRate: 67, unansweredLost: 1, recoveredCents: 300 });
  });

  it("has no win rate when nothing answered was decided", () => {
    const r = reasonHistory([h({ status: "UNDER_REVIEW" })], "PRODUCT_NOT_RECEIVED");
    expect(r).toMatchObject({ answered: 1, pending: 1, winRate: null, byItem: [] });
  });

  it("never adds amounts in different currencies together", () => {
    const r = reasonHistory(
      [
        h({ status: "WON", amountCents: 5000, currencyCode: "USD" }),
        h({ status: "WON", amountCents: 9000, currencyCode: "EUR" }),
        h({ status: "WON", amountCents: 1000, currencyCode: "eur" }),
      ],
      "PRODUCT_NOT_RECEIVED",
      "USD",
    );
    expect(r.recoveredCents).toBe(5000);
    expect(r.recoveredOther).toEqual([{ currencyCode: "EUR", count: 2, cents: 10000 }]);
  });

  it("splits decided disputes by whether each checklist item was strong", () => {
    const r = reasonHistory(
      [
        h({ status: "WON", checklist: [delivered("strong"), avs("missing")] }),
        h({ status: "WON", checklist: [delivered("strong"), avs("strong")] }),
        h({ status: "LOST", checklist: [delivered("weak"), avs("strong")] }),
        h({ status: "WON", checklist: null }), // no pack: counted, no breakdown
        h({ status: "UNDER_REVIEW", checklist: [delivered("strong")] }), // not decided
      ],
      "PRODUCT_NOT_RECEIVED",
    );
    expect(r.won).toBe(3);
    expect(r.byItem).toEqual([
      { key: "avs", label: "Address verification (AVS)", withWon: 1, withLost: 1, withoutWon: 1, withoutLost: 0 },
      { key: "delivery_confirmation", label: "Delivery confirmation", withWon: 2, withLost: 0, withoutWon: 0, withoutLost: 1 },
    ]);
  });
});

describe("crossStoreRate", () => {
  const counts = (shops: number, wonEach: number, lostEach: number): StoreOutcomeCount[] =>
    Array.from({ length: shops }, (_, i) => [
      { shopId: `s${i}`, status: "WON", count: wonEach },
      { shopId: `s${i}`, status: "LOST", count: lostEach },
    ]).flat();

  it("needs at least 5 stores and 20 decided disputes", () => {
    expect(BENCHMARK_MIN_SHOPS).toBe(5);
    expect(BENCHMARK_MIN_DECIDED).toBe(20);
    expect(crossStoreRate(counts(5, 3, 1), "PRODUCT_NOT_RECEIVED")).toEqual({ reason: "PRODUCT_NOT_RECEIVED", winRate: 75, decided: 20 });
    expect(crossStoreRate(counts(4, 30, 10), "PRODUCT_NOT_RECEIVED")).toBeNull(); // too few stores
    expect(crossStoreRate([...counts(4, 3, 1), { shopId: "s9", status: "WON", count: 3 }], "X")).toBeNull(); // 19 decided
  });

  it("ignores empty groups and other statuses when counting stores", () => {
    const c = [...counts(4, 4, 1), { shopId: "s8", status: "WON", count: 0 }, { shopId: "s9", status: "UNDER_REVIEW", count: 9 }];
    expect(crossStoreRate(c, "X")).toBeNull();
  });

  it("returns only the rate, the reason and the count", () => {
    const r = crossStoreRate(counts(6, 4, 0), "FRAUDULENT");
    expect(Object.keys(r!).sort()).toEqual(["decided", "reason", "winRate"]);
  });
});

describe("benchmarkLines", () => {
  const bench = (own: Partial<ReturnType<typeof reasonHistory>>, network: DisputeBenchmark["network"] = null): DisputeBenchmark => ({
    reason: "PRODUCT_NOT_RECEIVED",
    reasonLabel: "product not received",
    currencyCode: "USD",
    own: { ...reasonHistory([], "PRODUCT_NOT_RECEIVED"), ...own },
    network,
  });

  it("says how many answered disputes were won, what's pending and what was kept", () => {
    const l = benchmarkLines(bench({ won: 3, lost: 1, pending: 1, answered: 5, recoveredCents: 12000, recoveredOther: [{ currencyCode: "EUR", count: 1, cents: 5000 }] }));
    expect(l.own).toEqual([
      'You\'ve won 3 of 4 "product not received" disputes you answered, and 1 is still with the bank.',
      "That's $120.00 + €50.00 kept.",
    ]);
    expect(l.network).toBeNull();
  });

  it("mentions lost disputes nobody answered", () => {
    expect(benchmarkLines(bench({ unansweredLost: 1 })).own).toEqual(["You lost 1 dispute of this kind you didn't answer."]);
    expect(benchmarkLines(bench({ won: 1, unansweredLost: 2 })).own).toEqual([
      'You\'ve won 1 of 1 "product not received" dispute you answered.',
      "And you lost 2 disputes of this kind you didn't answer.",
    ]);
  });

  it("lists items on this dispute first and says whether it has them", () => {
    const byItem = [
      { key: "a", label: "Customer history", withWon: 5, withLost: 0, withoutWon: 0, withoutLost: 0 },
      { key: "b", label: "Delivery confirmation", withWon: 3, withLost: 0, withoutWon: 0, withoutLost: 2 },
      { key: "c", label: "Tracking number", withWon: 0, withLost: 0, withoutWon: 1, withoutLost: 1 }, // never strong
    ];
    const l = benchmarkLines(bench({ won: 5, byItem }), [{ key: "b", status: "missing" }]);
    expect(l.items).toEqual([
      "Delivery confirmation: 3 of 3 won when you had it. This one doesn't yet.",
      "Customer history: 5 of 5 won when you had it.",
    ]);
    expect(benchmarkLines(bench({ won: 5, byItem }), [{ key: "a", status: "strong" }], 1).items).toEqual([
      "Customer history: 5 of 5 won when you had it. This one has it.",
    ]);
  });

  it("adds the cross-store line and is empty with no history", () => {
    expect(benchmarkLines(bench({}))).toEqual({ own: [], items: [], network: null });
    const l = benchmarkLines(bench({}, { reason: "PRODUCT_NOT_RECEIVED", winRate: 64, decided: 25 }));
    expect(l.network).toBe('Across stores using StorePilot, 64% of answered "product not received" disputes were won (25 decided).');
  });
});
