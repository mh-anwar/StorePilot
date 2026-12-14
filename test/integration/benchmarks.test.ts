// Outcome benchmarks on the dispute page (views.server.ts disputeBenchmark):
// the shop's own record per reason, and the anonymized cross-store win rate
// that only appears with enough stores and decided disputes, never counts demo
// stores, and never carries another store's ids, domains or amounts.
import { beforeEach, describe, expect, it } from "vitest";
import { demoContext, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { benchmarkLines } from "../../app/lib/disputes/stats";
import { clearNetworkRateCache, disputeBenchmark } from "../../app/lib/disputes/views.server";
import { detailLoader } from "../../app/lib/handlers.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(async () => {
  await resetDb();
  await resetAllDemoStores();
  clearNetworkRateCache();
});

const PNR = "PRODUCT_NOT_RECEIVED";
let seq = 0;

async function shop(domain: string, isDemo = false) {
  return prisma.shop.create({ data: { domain, isDemo } });
}

/** Adds answered, decided disputes of `reason` to a shop. */
async function decided(shopId: string, reason: string, won: number, lost: number, opts: { answered?: boolean; amountCents?: number } = {}) {
  const statuses = [...Array(won).fill("WON"), ...Array(lost).fill("LOST")];
  for (const status of statuses) {
    seq++;
    await prisma.dispute.create({
      data: {
        shopId,
        shopifyId: `gid://shopify/ShopifyPaymentsDispute/${seq}`,
        type: "CHARGEBACK",
        status,
        reason,
        amountCents: opts.amountCents ?? 1000,
        currencyCode: "USD",
        initiatedAt: new Date("2026-09-01T00:00:00Z"),
        evidenceSentOn: opts.answered === false ? null : new Date("2026-09-05T00:00:00Z"),
        finalizedOn: new Date("2026-10-01T00:00:00Z"),
      },
    });
  }
  // The cross-store rate is cached for an hour; these tests change it on purpose.
  clearNetworkRateCache();
}

describe("cross-store win rate", () => {
  it("appears with 5 stores and 20 decided disputes, not before", async () => {
    const me = await makeStore();
    const others = await Promise.all([1, 2, 3, 4].map((i) => shop(`other-${i}.myshopify.com`)));
    for (const s of others) await decided(s.id, PNR, 3, 1);
    await decided(me.shop.id, PNR, 2, 1); // 5 stores, 19 decided
    expect((await disputeBenchmark(me, PNR)).network).toBeNull();

    await decided(me.shop.id, PNR, 1, 0); // 20 decided
    const b = await disputeBenchmark(me, PNR);
    expect(b.network).toEqual({ reason: PNR, winRate: 75, decided: 20 });
    // Other reasons don't count toward this one.
    expect((await disputeBenchmark(me, "FRAUDULENT")).network).toBeNull();
  });

  it("needs 5 different stores however many disputes there are", async () => {
    const me = await makeStore();
    const others = await Promise.all([1, 2, 3].map((i) => shop(`other-${i}.myshopify.com`)));
    for (const s of [me.shop, ...others]) await decided(s.id, PNR, 10, 5);
    expect((await disputeBenchmark(me, PNR)).network).toBeNull();
  });

  it("leaves out demo stores and disputes nobody answered", async () => {
    const me = await makeStore();
    const real = await Promise.all([1, 2, 3].map((i) => shop(`other-${i}.myshopify.com`)));
    for (const s of [me.shop, ...real]) await decided(s.id, PNR, 4, 1);
    const demo = await shop("demo-abc.myshopify.com", true);
    await decided(demo.id, PNR, 10, 10);
    const quiet = await shop("quiet.myshopify.com");
    await decided(quiet.id, PNR, 0, 5, { answered: false });
    expect((await disputeBenchmark(me, PNR)).network).toBeNull();

    // A fifth real store that answered: now it counts, still without the demo or unanswered ones.
    const fifth = await shop("fifth.myshopify.com");
    await decided(fifth.id, PNR, 1, 1);
    expect((await disputeBenchmark(me, PNR)).network).toEqual({ reason: PNR, winRate: 77, decided: 22 });
  });

  it("never carries another store's ids, domains or amounts", async () => {
    const me = await makeStore();
    const others = await Promise.all([1, 2, 3, 4, 5].map((i) => shop(`secret-${i}.myshopify.com`)));
    for (const s of others) await decided(s.id, PNR, 4, 1, { amountCents: 987654 });
    const b = await disputeBenchmark(me, PNR);
    expect(b.network).not.toBeNull();
    const json = JSON.stringify(b);
    for (const s of others) {
      expect(json).not.toContain(s.id);
      expect(json).not.toContain(s.domain);
    }
    expect(json).not.toContain("987654");
    expect(json).not.toContain("9876.54");
    expect(b.own).toMatchObject({ answered: 0, won: 0, lost: 0, recoveredCents: 0 });
  });
});

describe("own record", () => {
  it("counts only this shop's disputes", async () => {
    const me = await makeStore();
    const other = await shop("other.myshopify.com");
    await decided(other.id, PNR, 7, 0, { amountCents: 5555 });
    await decided(me.shop.id, PNR, 2, 1, { amountCents: 2500 });
    await decided(me.shop.id, PNR, 0, 1, { answered: false });
    const b = await disputeBenchmark(me, PNR);
    expect(b.own).toMatchObject({ answered: 3, won: 2, lost: 1, unansweredLost: 1, winRate: 67, recoveredCents: 5000 });
    expect(b.currencyCode).toBe("USD");
  });

  it("reads strong checklist items from the stored assessment, and skips damaged ones", async () => {
    const me = await makeStore();
    await decided(me.shop.id, PNR, 2, 0);
    const [a, bad] = await prisma.dispute.findMany({ where: { shopId: me.shop.id } });
    const checklist = [{ key: "delivery_confirmation", label: "Delivery confirmation", status: "strong", detail: "x", weight: 30 }];
    await prisma.dispute.update({ where: { id: a.id }, data: { assessment: JSON.stringify({ score: 80, recommendation: "FIGHT", reasons: [], checklist }) } });
    await prisma.dispute.update({ where: { id: bad.id }, data: { assessment: "{not json" } });
    const b = await disputeBenchmark(me, PNR);
    expect(b.own.won).toBe(2);
    expect(b.own.byItem).toEqual([
      { key: "delivery_confirmation", label: "Delivery confirmation", withWon: 1, withLost: 0, withoutWon: 0, withoutLost: 0 },
    ]);
  });
});

describe("dispute page", () => {
  const VISITOR = "fedcba9876543210fedcba9876543210";
  const visit = () => new Request("http://app.test/demo", { headers: { Cookie: `sp_demo=${VISITOR}` } });

  it("shows the demo store's won and lost history", async () => {
    const ctx = await demoContext(visit());
    const open = (reason: string) =>
      prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, reason, status: "NEEDS_RESPONSE" } });

    const pnr = await detailLoader(ctx, (await open(PNR)).id);
    expect(pnr.benchmark.own).toMatchObject({ won: 1, lost: 0 });
    expect(pnr.benchmark.network).toBeNull();
    expect(benchmarkLines(pnr.benchmark, pnr.assessment?.checklist).own[0]).toBe(
      'You\'ve won 1 of 1 "product not received" dispute you answered.',
    );

    const fraud = await detailLoader(ctx, (await open("FRAUDULENT")).id);
    expect(benchmarkLines(fraud.benchmark).own).toEqual(["You lost 1 dispute of this kind you didn't answer."]);

    const duplicate = await detailLoader(ctx, (await open("DUPLICATE")).id);
    expect(benchmarkLines(duplicate.benchmark)).toEqual({ own: [], items: [], network: null });
  });
});
