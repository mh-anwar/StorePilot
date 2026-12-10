// The evidence packet PDF route: scoped to the requesting store, and only
// for disputes that have a pack and still hold the customer's data.
import { beforeEach, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildPack, draftEvidence, saveEvidenceNotes } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { evidencePacketResponse } from "../../app/lib/disputes/packet/packet.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

async function setup(domain = "a.myshopify.com", orderName = "#1041") {
  const ctx = await makeStore({ domain, plan: "growth" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName } });
  return { ctx, d };
}

it("returns the store's own packet as a PDF attachment", async () => {
  const { ctx, d } = await setup();
  await buildPack(ctx, d.id);
  await saveEvidenceNotes(ctx, d.id, "Customer emailed on Jul 6 to say the parcel arrived.");
  await draftEvidence(ctx, d.id);

  const res = await evidencePacketResponse(ctx, d.id);
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toBe("application/pdf");
  expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="evidence-1041.pdf"');
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  const bytes = new Uint8Array(await res.arrayBuffer());
  expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
  expect(bytes.byteLength).toBeLessThan(2 * 1024 * 1024);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
});

it("404s another store's dispute and an unknown id", async () => {
  const a = await setup("a.myshopify.com");
  const b = await setup("b.myshopify.com");
  await buildPack(b.ctx, b.d.id);
  const res = await evidencePacketResponse(a.ctx, b.d.id);
  expect(res.status).toBe(404);
  expect(res.headers.get("Content-Type")).toMatch(/text\/plain/);
  expect(await res.text()).toBe("Dispute not found");
  expect((await evidencePacketResponse(a.ctx, "nope")).status).toBe(404);
  // The owner still gets theirs.
  expect((await evidencePacketResponse(b.ctx, b.d.id)).status).toBe(200);
});

it("404s a dispute with no evidence pack yet", async () => {
  const { ctx, d } = await setup();
  const res = await evidencePacketResponse(ctx, d.id);
  expect(res.status).toBe(404);
  expect(await res.text()).toMatch(/evidence pack/);
});

it("refuses a dispute whose customer data was erased", async () => {
  const { ctx, d } = await setup();
  await buildPack(ctx, d.id);
  await prisma.dispute.update({ where: { id: d.id }, data: { redactedAt: new Date() } });
  const res = await evidencePacketResponse(ctx, d.id);
  expect(res.status).toBe(410);
  expect(res.headers.get("Content-Type")).toMatch(/text\/plain/);
});
