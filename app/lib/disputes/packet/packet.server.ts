// Loads one dispute's evidence (scoped to the store) and answers with its
// packet as a PDF. Used by /app/disputes/:id/packet.pdf and the demo's twin.

import prisma from "../../../db.server";
import type { StoreContext } from "../../context.server";
import { assessmentOf, draftView, latestDraft, rowToRemote, snapshotOf } from "../records.server";
import { buildPacket, PacketUnavailableError } from "./model";
import { renderPacketPdf } from "./render.server";

function plain(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export async function evidencePacketResponse(ctx: StoreContext, disputeId: string, now = new Date()): Promise<Response> {
  // Another store's dispute looks exactly like a missing one.
  const row = await prisma.dispute.findFirst({ where: { id: disputeId, shopId: ctx.shop.id } });
  if (!row) return plain("Dispute not found", 404);
  const draftRow = await latestDraft(row.id);
  try {
    const model = buildPacket({
      dispute: rowToRemote(row),
      snapshot: snapshotOf(row),
      assessment: assessmentOf(row),
      draft: draftRow ? draftView(draftRow).fields : null,
      merchantNotes: row.evidenceNotes,
      storeName: ctx.shop.name ?? ctx.shop.domain,
      supportEmail: ctx.shop.supportEmail,
      redactedAt: row.redactedAt,
      snapshotAt: row.snapshotAt,
      now,
    });
    const pdf = await renderPacketPdf(model);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${model.filename}"`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PacketUnavailableError) {
      return plain(error.message, error.code === "redacted" ? 410 : 404);
    }
    throw error;
  }
}
