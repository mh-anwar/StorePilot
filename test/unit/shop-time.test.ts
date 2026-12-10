import { describe, expect, it } from "vitest";
import {
  cleanZone,
  endOfShopDay,
  formatShopDate,
  isValidZone,
  monthLabel,
  shopMonthKey,
  shopZone,
  startOfShopMonth,
} from "../../app/lib/shop-time";

const TORONTO = "America/Toronto";

describe("zones", () => {
  it("accepts IANA names and rejects anything else", () => {
    expect(isValidZone(TORONTO)).toBe(true);
    expect(isValidZone("UTC")).toBe(true);
    expect(isValidZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidZone("")).toBe(false);
    expect(isValidZone(null)).toBe(false);
    expect(isValidZone(42)).toBe(false);
    expect(cleanZone(" Europe/Paris ")).toBe("Europe/Paris");
    expect(cleanZone("(GMT-05:00) Eastern Time")).toBeNull();
  });

  it("falls back to UTC for a missing or invalid zone", () => {
    expect(shopZone({ timezone: TORONTO })).toBe(TORONTO);
    expect(shopZone({ timezone: null })).toBe("UTC");
    expect(shopZone({})).toBe("UTC");
    expect(shopZone(null)).toBe("UTC");
    expect(shopZone({ timezone: "Not/AZone" })).toBe("UTC");
    expect(shopZone("Asia/Tokyo")).toBe("Asia/Tokyo");
  });
});

describe("formatShopDate", () => {
  // 11:59 PM in Toronto on Dec 10 is already Dec 11 in UTC.
  const due = "2026-12-11T04:59:00Z";

  it("formats in the shop's zone", () => {
    expect(formatShopDate(due, TORONTO)).toBe("Dec 10, 2026");
    expect(formatShopDate(due, TORONTO, "deadline")).toBe("Dec 10, 11:59 PM EST");
    expect(formatShopDate(due, TORONTO, "datetime")).toBe("Dec 10, 2026, 11:59 PM EST");
    expect(formatShopDate(due, TORONTO, "iso")).toBe("2026-12-10");
    expect(formatShopDate("2026-07-01T02:00:00Z", TORONTO, "month")).toBe("June 2026");
    expect(formatShopDate("2026-07-01T02:00:00Z", TORONTO, "monthShort")).toBe("Jun 2026");
  });

  it("uses UTC without a zone, or with an invalid one", () => {
    expect(formatShopDate(due, null)).toBe("Dec 11, 2026");
    expect(formatShopDate(due, undefined, "deadline")).toBe("Dec 11, 4:59 AM UTC");
    expect(formatShopDate(due, "Bogus/Zone", "iso")).toBe("2026-12-11");
  });

  it("shows daylight time in summer", () => {
    expect(formatShopDate("2026-07-05T03:59:00Z", TORONTO, "deadline")).toBe("Jul 4, 11:59 PM EDT");
  });

  it("gives an empty string for a missing or unreadable date", () => {
    expect(formatShopDate(null, TORONTO)).toBe("");
    expect(formatShopDate(undefined, TORONTO)).toBe("");
    expect(formatShopDate("not a date", TORONTO)).toBe("");
  });

  it("accepts Date objects and zones east of UTC", () => {
    expect(formatShopDate(new Date("2026-07-04T13:00:00Z"), "Pacific/Auckland", "iso")).toBe("2026-07-05");
  });
});

describe("months", () => {
  it("buckets by the shop's month, not UTC's", () => {
    // Nov 30, 10 PM in Toronto is Dec 1 in UTC.
    expect(shopMonthKey("2026-12-01T03:00:00Z", TORONTO)).toBe("2026-11");
    expect(shopMonthKey("2026-12-01T03:00:00Z", null)).toBe("2026-12");
    expect(shopMonthKey(new Date("2026-12-31T12:00:00Z"), "Pacific/Kiritimati")).toBe("2027-01");
  });

  it("labels month keys", () => {
    expect(monthLabel("2026-11")).toBe("Nov 2026");
    expect(monthLabel("2026-11", true)).toBe("November 2026");
    expect(monthLabel("garbage")).toBe("garbage");
  });

  it("finds the instant a shop month starts", () => {
    expect(startOfShopMonth("2026-11", TORONTO).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(startOfShopMonth("2026-12", TORONTO).toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(startOfShopMonth("2026-12", null).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
});

describe("endOfShopDay", () => {
  it("ends at local midnight", () => {
    expect(endOfShopDay("2026-12-10T15:00:00Z", TORONTO).toISOString()).toBe("2026-12-11T04:59:59.999Z");
    expect(endOfShopDay("2026-12-10T15:00:00Z", "Asia/Kolkata").toISOString()).toBe("2026-12-10T18:29:59.999Z");
  });

  it("uses UTC without a zone", () => {
    expect(endOfShopDay("2026-12-10T15:00:00Z", null).toISOString()).toBe("2026-12-10T23:59:59.999Z");
    expect(endOfShopDay("2026-12-10T15:00:00Z", "Bad/Zone").toISOString()).toBe("2026-12-10T23:59:59.999Z");
  });

  it("handles the spring-forward day (23 hours)", () => {
    // Toronto, Mar 8 2026: clocks jump 2 AM -> 3 AM. The day ends at midnight EDT.
    expect(endOfShopDay("2026-03-08T12:00:00Z", TORONTO).toISOString()).toBe("2026-03-09T03:59:59.999Z");
    // Late evening of Mar 7 (EST) is still Mar 7 locally.
    expect(endOfShopDay("2026-03-08T03:00:00Z", TORONTO).toISOString()).toBe("2026-03-08T04:59:59.999Z");
  });

  it("handles the fall-back day (25 hours)", () => {
    expect(endOfShopDay("2026-11-01T12:00:00Z", TORONTO).toISOString()).toBe("2026-11-02T04:59:59.999Z");
  });

  it("handles a zone whose DST change happens at midnight", () => {
    // Santiago leaves DST at 00:00 on Apr 5 2026; Apr 5 ends at midnight -04.
    expect(endOfShopDay("2026-04-05T12:00:00Z", "America/Santiago").toISOString()).toBe("2026-04-06T03:59:59.999Z");
  });

  it("gives an invalid date for an invalid input", () => {
    expect(Number.isNaN(endOfShopDay("nope", TORONTO).getTime())).toBe(true);
  });
});
