import { describe, expect, it } from "vitest";
import { lastMonths, monthLabel, outcomesByMonth, outcomesByReason, type OutcomeRow } from "../../app/lib/disputes/stats";

const now = new Date("2026-12-03T12:00:00Z");
const row = (over: Partial<OutcomeRow>): OutcomeRow => ({
  status: "NEEDS_RESPONSE",
  reason: "FRAUDULENT",
  amountCents: 1000,
  initiatedAt: "2026-12-01T00:00:00Z",
  finalizedOn: null,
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
      { month: "2026-11", opened: 0, won: 0, lost: 0, recoveredCents: 0, lostCents: 0, winRate: null },
      { month: "2026-12", opened: 0, won: 0, lost: 0, recoveredCents: 0, lostCents: 0, winRate: null },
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

it("labels months", () => {
  expect(monthLabel("2026-11")).toBe("Nov 2026");
});
