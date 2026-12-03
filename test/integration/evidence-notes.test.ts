// The merchant's own evidence notes, and the optional evidence a pack reads:
// saved through the dispute page's action, rescored for free, drafted into
// the letter, erased with the customer's data.
import { beforeEach, expect, it } from "vitest";
import { buildPack, draftEvidence, saveEvidenceNotes, sendToShopify } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { assessmentOf, draftView, latestDraft, packsUsed, snapshotOf } from "../../app/lib/disputes/records.server";
import { detailAction } from "../../app/lib/handlers.server";
import { handleCompliance } from "../../app/lib/gdpr.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

beforeEach(resetDb);

const NOTES = "Maya emailed on the delivery day to say the pack arrived and fits well.";

async function setup(orderName = "#1041") {
  const ctx = await makeStore({ plan: "growth" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName } });
  return { ctx, d };
}

function form(fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request("http://localhost/app/disputes/x", { method: "POST", body });
}

it("the pack holds the optional evidence the store can read", async () => {
  const { ctx, d } = await setup();
  const { snapshot, assessment } = await buildPack(ctx, d.id);
  expect(snapshot.customerHistory).toMatchObject({ priorGoodOrders: 4, priorDisputed: 0 });
  expect(snapshot.risk).toMatchObject({ level: "LOW" });
  expect(snapshot.fulfillments[0].events?.at(-1)).toMatchObject({ status: "DELIVERED", location: "Portland, OR" });
  expect(snapshot.timeline?.some((e) => e.kind === "comment")).toBe(true);
  expect(snapshot.unavailable).toEqual(["returns"]);
  expect(assessment.recommendation).toBe("FIGHT");
});

it("saves notes through the page action, rescores without charging a pack, and drafts them in", async () => {
  const { ctx, d } = await setup();
  const before = (await buildPack(ctx, d.id)).assessment;
  const saved = await detailAction(ctx, d.id, form({ intent: "save_notes", evidenceNotes: `  ${NOTES}  ` }));
  expect(saved).toMatchObject({ ok: true, message: expect.stringMatching(/when you draft it/) });
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(row.evidenceNotes).toBe(NOTES);
  const after = assessmentOf(row)!;
  expect(after.checklist.find((i) => i.key === "communication")?.status).toBe("strong");
  expect(after.score).toBeGreaterThan(before.score);
  expect(row.score).toBe(after.score);
  expect(await packsUsed(ctx.shop.id)).toBe(1);

  expect(await detailAction(ctx, d.id, form({ intent: "save_notes", evidenceNotes: NOTES }))).toMatchObject({ ok: true, message: "Notes unchanged." });

  await draftEvidence(ctx, d.id);
  expect(draftView((await latestDraft(d.id))!).fields.uncategorizedText).toContain(NOTES);
  expect(await detailAction(ctx, d.id, form({ intent: "save_notes", evidenceNotes: NOTES + " Again." }))).toMatchObject({ message: expect.stringMatching(/Redraft/) });

  // A rebuild keeps the notes in the score.
  const rebuilt = await buildPack(ctx, d.id);
  expect(rebuilt.assessment.checklist.find((i) => i.key === "communication")?.status).toBe("strong");

  // Clearing them removes the item again.
  await detailAction(ctx, d.id, form({ intent: "save_notes", evidenceNotes: "   " }));
  const cleared = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(cleared.evidenceNotes).toBeNull();
  expect(assessmentOf(cleared)!.checklist.find((i) => i.key === "communication")?.status).toBe("weak"); // the staff comment remains
  const kinds = await prisma.activity.findMany({ where: { disputeId: d.id, message: { contains: "evidence notes" } } });
  expect(kinds.map((a) => a.message)).toEqual(expect.arrayContaining([expect.stringMatching(/added/), expect.stringMatching(/updated/), expect.stringMatching(/removed/)]));
});

it("accepts notes before a pack exists, and rejects them when too long or after submission", async () => {
  const { ctx, d } = await setup();
  const { changed } = await saveEvidenceNotes(ctx, d.id, NOTES);
  expect(changed).toBe(true);
  expect(snapshotOf(await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } }))).toBeNull();
  expect((await buildPack(ctx, d.id)).assessment.checklist.find((i) => i.key === "communication")?.status).toBe("strong");

  expect(await detailAction(ctx, d.id, form({ intent: "save_notes", evidenceNotes: "x".repeat(2001) }))).toMatchObject({ ok: false, error: expect.stringMatching(/up to 2000/) });

  const draft = await draftEvidence(ctx, d.id);
  await sendToShopify(ctx, d.id, draftView(draft).fields, { submit: true });
  await expect(saveEvidenceNotes(ctx, d.id, "late")).rejects.toThrow(/already submitted/);
});

it("customers/redact erases the notes and the new free-text evidence", async () => {
  const { ctx, d } = await setup();
  await saveEvidenceNotes(ctx, d.id, NOTES);
  await buildPack(ctx, d.id);
  await handleCompliance("customers/redact", ctx.shop.domain, { customer: { id: 7741 }, orders_to_redact: [5141] });
  const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
  expect(row.evidenceNotes).toBeNull();
  const everything = JSON.stringify(row);
  for (const pii of ["maya.okafor@example.com", "hip belt", "Portland, OR", "Maya emailed"]) expect(everything).not.toContain(pii);
  await expect(saveEvidenceNotes(ctx, d.id, "again")).rejects.toThrow(/erased/);
});
