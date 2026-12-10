// Inbox search, CSV export and dashboard numbers against a real database.
import { beforeEach, expect, it } from "vitest";
import { CSV_HEADER } from "../../app/lib/disputes/csv";
import { buildPack } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { exportDisputes, listDisputes } from "../../app/lib/disputes/views.server";
import { disputesCsvExport } from "../../app/lib/handlers.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

it("the CSV export only contains the requesting store's disputes", async () => {
  const a = await makeStore({ domain: "a.myshopify.com" });
  const b = await makeStore({ domain: "b.myshopify.com" });
  await syncDisputes(a);
  await syncDisputes(b);
  // Make store B's copies recognisable.
  await prisma.dispute.updateMany({ where: { shopId: b.shop.id }, data: { orderName: "#OTHER" } });

  const res = await disputesCsvExport(a, new Request("https://app.test/app/disputes.csv"));
  expect(res.headers.get("Content-Type")).toMatch(/text\/csv/);
  expect(res.headers.get("Content-Disposition")).toMatch(/attachment; filename="storepilot-disputes-\d{4}-\d{2}-\d{2}\.csv"/);
  const text = await res.text();
  const lines = text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
  expect(lines[0]).toBe(CSV_HEADER.join(","));
  expect(lines.length - 1).toBe(await prisma.dispute.count({ where: { shopId: a.shop.id } }));
  expect(text).not.toContain("#OTHER");
  // No customer details in the file.
  expect(text).not.toMatch(/@example\.com/);
});

it("the export follows ?tab= and ?q=, and defaults to every dispute", async () => {
  const ctx = await makeStore();
  await syncDisputes(ctx);
  const total = await prisma.dispute.count({ where: { shopId: ctx.shop.id } });
  expect(await exportDisputes(ctx)).toHaveLength(total);
  const won = await exportDisputes(ctx, "won");
  expect(won.every((r) => r.status === "WON")).toBe(true);
  const one = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: { not: null } } });
  const res = await disputesCsvExport(ctx, new Request(`https://app.test/x?q=${encodeURIComponent(one.orderName!)}`));
  const lines = (await res.text()).trimEnd().split("\r\n");
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain(one.orderName!);
});

it("inbox search finds disputes by customer name once a pack exists", async () => {
  const ctx = await makeStore({ plan: "pro" });
  await syncDisputes(ctx);
  const open = await listDisputes(ctx, "open");
  expect(open.length).toBeGreaterThan(0);
  const target = open[0];
  await buildPack(ctx, target.id);
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: target.id } });
  const customer = (JSON.parse(row.snapshot!) as { customer: { lastName: string | null } | null }).customer;
  if (customer?.lastName) {
    const hits = await listDisputes(ctx, "all", customer.lastName.toUpperCase());
    expect(hits.map((h) => h.id)).toContain(target.id);
  }
  expect(await listDisputes(ctx, "all", "no-such-customer-xyz")).toEqual([]);
  const byOrder = await listDisputes(ctx, "all", target.orderName!.replace("#", ""));
  expect(byOrder.map((h) => h.id)).toContain(target.id);
});
