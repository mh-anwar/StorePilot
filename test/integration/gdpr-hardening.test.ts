// Privacy edge cases: erasure racing a pack build or a draft, old exports,
// duplicate deliveries, and the card's last four digits.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPack, draftEvidence, saveEdits, saveEvidenceNotes } from "../../app/lib/disputes/pack.server";
import { setAnthropicClient, type MessagesClient } from "../../app/lib/disputes/draft/ai.server";
import { packsUsed, snapshotOf } from "../../app/lib/disputes/records.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { privacyExport } from "../../app/lib/handlers.server";
import { handleCompliance, privacyRequests, purgeOldPrivacyExports, scrubSnapshot } from "../../app/lib/gdpr.server";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);
afterEach(() => setAnthropicClient(null));

async function store(plan = "pro") {
  const ctx = await makeStore({ plan });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1041" } });
  return { ctx, d };
}

type Ctx = Awaited<ReturnType<typeof store>>["ctx"];
const redactOrder = (ctx: Ctx, orderId: string) =>
  handleCompliance("customers/redact", ctx.shop.domain, { customer: { id: 999999 }, orders_to_redact: [orderId] });

describe("erasure during in-flight work", () => {
  it("a customers/redact that lands while the pack is being read from Shopify wins: no PII is written back", async () => {
    const { ctx, d } = await store("free");
    const racing: AdminClient = {
      graphql: async <T,>(q: string, v?: Record<string, unknown>) => {
        const result = await ctx.admin.graphql<T>(q, v);
        if (q.includes("StorePilotOrderEvidence")) await redactOrder(ctx, d.orderId!);
        return result;
      },
    };
    await expect(buildPack({ ...ctx, admin: racing }, d.id)).rejects.toThrow(/erased/);
    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.redactedAt).not.toBeNull();
    expect(row.snapshot).toBeNull();
    expect(row.assessment).toBeNull();
    // The pack wasn't charged either.
    expect(await packsUsed(ctx.shop.id)).toBe(0);
  });

  it("a redact during a Claude draft: the draft written afterwards is dropped", async () => {
    const { ctx, d } = await store("pro");
    await buildPack(ctx, d.id);
    const slowClaude: MessagesClient = {
      beta: {
        messages: {
          parse: (async () => {
            await redactOrder(ctx, d.orderId!);
            throw new Error("overloaded"); // falls back to the template, which is written after the redact
          }) as unknown as MessagesClient["beta"]["messages"]["parse"],
        },
      },
    };
    setAnthropicClient(slowClaude);
    await expect(draftEvidence(ctx, d.id)).rejects.toThrow(/erased/);
    expect(await prisma.evidenceDraft.count({ where: { disputeId: d.id } })).toBe(0);
    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(snapshotOf(row)?.customer?.email ?? null).toBeNull();
  });

  it("writes after an erasure are refused", async () => {
    const { ctx, d } = await store("pro");
    await draftEvidence(ctx, d.id);
    await redactOrder(ctx, d.orderId!);
    await expect(saveEdits(ctx, d.id, { uncategorizedText: "Maya Okafor, 12 Elm St" })).rejects.toThrow(/erased/);
    await expect(saveEvidenceNotes(ctx, d.id, "Called Maya")).rejects.toThrow(/erased/);
    const drafts = await prisma.evidenceDraft.findMany({ where: { disputeId: d.id } });
    expect(drafts.every((x) => !x.fields.includes("Maya"))).toBe(true);
  });
});

describe("data request exports", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("are cleared after 30 days, keeping the request row", async () => {
    const { ctx } = await store("pro");
    const now = new Date();
    const req = (createdAt: Date, id: number) =>
      prisma.gdprRequest.create({
        data: {
          shopDomain: ctx.shop.domain,
          topic: "customers/data_request",
          customerId: "7741",
          payload: JSON.stringify({ dataRequestId: id }),
          status: "completed",
          result: JSON.stringify({ disputes: 1, data: [{ evidencePack: { customer: { email: "maya.okafor@example.com" } } }] }),
          createdAt,
          completedAt: createdAt,
        },
      });
    const old = await req(new Date(now.getTime() - 31 * DAY), 1);
    const recent = await req(new Date(now.getTime() - 5 * DAY), 2);
    const redact = await prisma.gdprRequest.create({
      data: { shopDomain: ctx.shop.domain, topic: "customers/redact", payload: "{}", status: "completed", createdAt: new Date(now.getTime() - 90 * DAY) },
    });

    expect(await purgeOldPrivacyExports(now)).toBe(1);
    const oldRow = await prisma.gdprRequest.findUniqueOrThrow({ where: { id: old.id } });
    expect(oldRow.status).toBe("expired");
    expect(oldRow.result).not.toContain("@");
    expect((await prisma.gdprRequest.findUniqueOrThrow({ where: { id: recent.id } })).result).toContain("maya.okafor");
    expect((await prisma.gdprRequest.findUniqueOrThrow({ where: { id: redact.id } })).status).toBe("completed");

    const list = await privacyRequests(ctx.shop.domain);
    expect(list.find((r) => r.id === old.id)?.hasExport).toBe(false);
    expect(list.find((r) => r.id === recent.id)?.hasExport).toBe(true);
    // The download route says the export is gone rather than serving the placeholder.
    expect((await privacyExport(ctx, old.id)).status).toBe(410);
    expect((await privacyExport(ctx, recent.id)).status).toBe(200);
    // Running it again changes nothing.
    expect(await purgeOldPrivacyExports(now)).toBe(0);
  });
});

describe("duplicate deliveries", () => {
  const request = { customer: { id: 7741, email: "maya.okafor@example.com" }, orders_requested: [5141], data_request: { id: 42 } };

  it("the same data request twice (even at once) is handled once", async () => {
    const { ctx } = await store("pro");
    await Promise.all([
      handleCompliance("customers/data_request", ctx.shop.domain, request, { webhookId: "w1" }),
      handleCompliance("customers/data_request", ctx.shop.domain, request, { webhookId: "w2" }),
    ]);
    await handleCompliance("customers/data_request", ctx.shop.domain, request, { webhookId: "w3" });
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/data_request" } })).toBe(1);
    expect(await prisma.activity.count({ where: { kind: "gdpr" } })).toBe(1);
    // A new request id is a new request.
    await handleCompliance("customers/data_request", ctx.shop.domain, { ...request, data_request: { id: 43 } });
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/data_request" } })).toBe(2);
    expect(await prisma.jobLock.count()).toBe(0);
  });

  it("a retried customers/redact (same webhook id) is recorded once", async () => {
    const { ctx } = await store("pro");
    const body = { customer: { id: 7741 }, orders_to_redact: [5141] };
    await handleCompliance("customers/redact", ctx.shop.domain, body, { webhookId: "r1" });
    await handleCompliance("customers/redact", ctx.shop.domain, body, { webhookId: "r1" });
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/redact" } })).toBe(1);
    // Without a webhook id there's nothing to dedupe on; erasing twice is harmless.
    await handleCompliance("customers/redact", ctx.shop.domain, body);
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/redact" } })).toBe(2);
  });

  it("duplicates are scoped to the shop", async () => {
    const a = await makeStore({ domain: "a.myshopify.com" });
    const b = await makeStore({ domain: "b.myshopify.com" });
    await handleCompliance("customers/data_request", a.shop.domain, request);
    await handleCompliance("customers/data_request", b.shop.domain, request);
    expect(await prisma.gdprRequest.count({ where: { topic: "customers/data_request" } })).toBe(2);
  });
});

describe("customers/redact", () => {
  it("scrubs the card's last four digits, keeping the brand and checks", async () => {
    const { ctx, d } = await store("pro");
    await buildPack(ctx, d.id);
    expect(snapshotOf(await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } }))?.payment.last4).toBeTruthy();
    await redactOrder(ctx, d.orderId!);
    const snap = snapshotOf(await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } }))!;
    expect(snap.payment.last4).toBeNull();
    expect(snap.payment.browserIp).toBeNull();
    expect(snap.payment.cardBrand).toBeTruthy();
  });

  it("scrubSnapshot drops last4", () => {
    const base = {
      orderId: "o", orderName: "#1", createdAt: "", totalCents: 1, currencyCode: "USD", sourceName: null, tags: [],
      customer: null, billingAddress: null, shippingAddress: null, lineItems: [],
      payment: { gateway: null, cardBrand: "Visa", last4: "4242", avsResultCode: "Y", cvvResultCode: "M", browserIp: "192.0.2.1" },
      fulfillments: [], refunds: [], policies: { refund: null, shipping: null, terms: null },
    };
    expect(scrubSnapshot(base as never).payment).toEqual({ gateway: null, cardBrand: "Visa", last4: null, avsResultCode: "Y", cvvResultCode: "M", browserIp: null });
  });
});
