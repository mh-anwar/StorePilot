// One store must never read or change another store's disputes, whatever id it
// passes. Store A acts on store B's ids everywhere a dispute id is taken.
import { beforeEach, describe, expect, it } from "vitest";
import { buildPack, decide, draftEvidence, saveEdits, saveEvidenceNotes, sendToShopify } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { handleCompliance } from "../../app/lib/gdpr.server";
import { detailAction, detailLoader, disputesCsvExport, privacyExport } from "../../app/lib/handlers.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const INTENTS = ["build", "draft", "save", "save_shopify", "submit", "accept", "fight", "undecide", "save_notes"];

async function twoStores() {
  const a = await makeStore({ plan: "pro", domain: "store-a.myshopify.com" });
  const b = await makeStore({ plan: "pro", domain: "store-b.myshopify.com" });
  await syncDisputes(a);
  await syncDisputes(b);
  // Both mocks serve the same fixtures; mark B's rows so a leak is visible.
  for (const d of await prisma.dispute.findMany({ where: { shopId: b.shop.id } })) {
    await prisma.dispute.update({ where: { id: d.id }, data: { orderName: `B-${d.orderName}` } });
  }
  const bDispute = await prisma.dispute.findFirstOrThrow({ where: { shopId: b.shop.id, orderName: "B-#1044" } });
  await draftEvidence(b, bDispute.id);
  const bRequest = await handleCompliance("customers/data_request", b.shop.domain, {
    customer: { id: 7741 },
    orders_requested: [5141],
    data_request: { id: 1 },
  });
  a.admin.calls.length = 0;
  b.admin.calls.length = 0;
  return { a, b, bDispute, bRequestId: (bRequest as { id: string }).id };
}

/** Everything that could change, for both stores. */
async function state() {
  const [disputes, drafts, activity, usage, locks] = await Promise.all([
    prisma.dispute.findMany({ orderBy: { id: "asc" } }),
    prisma.evidenceDraft.findMany({ orderBy: { id: "asc" } }),
    prisma.activity.count(),
    prisma.usageCounter.findMany({ orderBy: { shopId: "asc" } }),
    prisma.jobLock.count(),
  ]);
  return JSON.stringify({ disputes, drafts, activity, usage, locks });
}

const post = (fields: Record<string, string>) =>
  new Request("http://app.test/x", { method: "POST", body: new URLSearchParams(fields) });

describe("store A passing store B's dispute id", () => {
  it("is refused by every service function, with no writes and no Shopify calls", async () => {
    const { a, b, bDispute } = await twoStores();
    const before = await state();
    const NOT_HERE = /doesn't exist in this store/;
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["buildPack", () => buildPack(a, bDispute.id)],
      ["draftEvidence", () => draftEvidence(a, bDispute.id)],
      ["saveEdits", () => saveEdits(a, bDispute.id, { uncategorizedText: "x" })],
      ["saveEvidenceNotes", () => saveEvidenceNotes(a, bDispute.id, "x")],
      ["sendToShopify save", () => sendToShopify(a, bDispute.id, { uncategorizedText: "x" }, { submit: false })],
      ["sendToShopify submit", () => sendToShopify(a, bDispute.id, { uncategorizedText: "x" }, { submit: true })],
      ["decide accept", () => decide(a, bDispute.id, "ACCEPT")],
      ["decide fight", () => decide(a, bDispute.id, "FIGHT")],
      ["decide clear", () => decide(a, bDispute.id, null)],
    ];
    for (const [name, run] of calls) {
      await expect(run(), name).rejects.toThrow(NOT_HERE);
    }
    expect(await state()).toBe(before);
    expect(a.admin.calls).toEqual([]);
    expect(b.admin.calls).toEqual([]);
  });

  it("detailLoader answers 404", async () => {
    const { a, bDispute } = await twoStores();
    const thrown = await detailLoader(a, bDispute.id).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(404);
  });

  it.each(INTENTS)("detailAction %s is refused with no writes", async (intent) => {
    const { a, b, bDispute } = await twoStores();
    const before = await state();
    const r = await detailAction(a, bDispute.id, post({ intent, uncategorizedText: "Letter", evidenceNotes: "x" }));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/doesn't exist in this store/) });
    expect(await state()).toBe(before);
    expect(a.admin.calls).toEqual([]);
    expect(b.admin.calls).toEqual([]);
  });

  it("the CSV export only lists the store's own disputes", async () => {
    const { a } = await twoStores();
    for (const url of ["http://app.test/app/disputes.csv", "http://app.test/app/disputes.csv?tab=all", "http://app.test/app/disputes.csv?tab=all&q=B-"]) {
      const text = await (await disputesCsvExport(a, new Request(url))).text();
      expect(text).not.toContain("B-#");
    }
    const all = await (await disputesCsvExport(a, new Request("http://app.test/app/disputes.csv?tab=all"))).text();
    expect(all).toContain("#1044");
  });

  it("privacyExport of another store's request is a 404", async () => {
    const { a, b, bRequestId } = await twoStores();
    expect((await privacyExport(a, bRequestId)).status).toBe(404);
    expect((await privacyExport(b, bRequestId)).status).toBe(200);
  });
});
