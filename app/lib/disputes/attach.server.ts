// "Attach to Shopify dispute": puts the evidence packet PDF on the dispute's
// evidence in Shopify, so it reaches the bank with the rest of the response.
// It saves, it never submits: the merchant still presses Submit.
//
// Behind ATTACH_PACKET=on (off by default). Needs Admin API 2027-01 for
// uploadedFiles/deletedFileIds and the write_shopify_payments_dispute_file_uploads
// scope, which the app doesn't request yet. See docs/EVIDENCE_FILES.md.
//
// Flow: read the evidence's current files -> stagedUploadsCreate
// (DISPUTE_FILE_UPLOAD) -> POST the bytes to the staged target ->
// disputeEvidenceUpdate { uploadedFiles, deletedFileIds }. An earlier copy of
// the packet (same file name) is replaced in the same update.

import { PDFDocument } from "pdf-lib";
import prisma from "../../db.server";
import { logActivity, type StoreContext } from "../context.server";
import type { ActionResult } from "../action-result";
import { messageOf, UserFacingError } from "../errors";
import { acquireLease } from "../job-lock.server";
import { SUBMIT_CLAIM_TTL_MS, submitClaimName } from "../handlers.server";
import { AdminApiError, type AdminClient } from "../shopify/admin-client";
import {
  ATTACH_API_VERSION,
  DISPUTE_EVIDENCE_ATTACH_FILE,
  DISPUTE_EVIDENCE_FILES_QUERY,
  STAGED_UPLOADS_CREATE,
} from "../shopify/queries";
import { lockedReason } from "./deadline";
import { PacketUnavailableError } from "./packet/model";
import { packetPdfFor } from "./packet/packet.server";

/** Shopify takes under 4 MB for all files on one dispute together. */
export const MAX_DISPUTE_FILES_BYTES = 4 * 1024 * 1024;
/** Shopify refuses a file with more than 50 pages (TOO_MANY_PAGES). */
export const MAX_FILE_PAGES = 50;
const PDF = "application/pdf";

export function attachPacketEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ATTACH_PACKET === "on";
}

export interface StagedTarget {
  url: string;
  resourceUrl: string;
  parameters: Array<{ name: string; value: string }>;
}

export interface UploadFile {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
}

/** Sends the file to a staged upload target. */
export type Uploader = (target: StagedTarget, file: UploadFile) => Promise<void>;

/** The real upload: a multipart POST with Shopify's signed fields first and the file last. */
export function postToStagedTarget(fetchImpl: typeof fetch = fetch): Uploader {
  return async (target, file) => {
    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), file.filename);
    const res = await fetchImpl(target.url, { method: "POST", body: form });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error(`[attach] staged upload failed: HTTP ${res.status} ${detail.slice(0, 300)}`);
      throw new UserFacingError(`Shopify's file storage didn't take the packet (HTTP ${res.status}). Try again in a minute.`);
    }
  };
}

interface MockUploadTarget {
  receiveStagedUpload(url: string, parameters: StagedTarget["parameters"], bytes: Uint8Array): Promise<void>;
}

/** The demo and tests run on MockShopifyAdmin, which takes the upload itself. */
function uploaderFor(admin: AdminClient): Uploader {
  const mock = admin as Partial<MockUploadTarget>;
  if (typeof mock.receiveStagedUpload === "function") {
    return (target, file) => mock.receiveStagedUpload!(target.url, target.parameters, file.bytes);
  }
  return postToStagedTarget();
}

const PENDING = "Check the pending submission in Shopify before changing evidence.";

export interface AttachStatus {
  /** ATTACH_PACKET is on. When false the button is hidden. */
  enabled: boolean;
  canAttach: boolean;
  /** Why it can't be attached right now, in merchant words. */
  reason: string | null;
}

/** What the dispute page needs to decide whether to show the button. No Shopify call. */
export async function attachPacketStatus(ctx: StoreContext, disputeId: string, now = new Date()): Promise<AttachStatus> {
  if (!attachPacketEnabled()) return { enabled: false, canAttach: false, reason: null };
  const row = await prisma.dispute.findFirst({
    where: { id: disputeId, shopId: ctx.shop.id },
    select: { submissionPending: true, evidenceId: true, snapshot: true, status: true, evidenceSentOn: true, redactedAt: true, evidenceDueBy: true },
  });
  const reason = !row
    ? "That dispute doesn't exist in this store."
    : (lockedReason(row, now) ??
      (row.submissionPending ? PENDING : null) ??
      (!row.evidenceId ? "Shopify hasn't opened an evidence form for this dispute yet." : null) ??
      (!row.snapshot ? "Build the evidence pack first." : null));
  return { enabled: true, canAttach: !reason, reason };
}

export interface AttachResult {
  filename: string;
  bytes: number;
  pages: number;
  /** Earlier copies of the packet that this one replaced. */
  replaced: number;
}

type FileUpload = { id: string; originalFileName: string | null; fileSize: number };
type UserError = { field: string[] | null; message: string; code?: string | null };

const NO_SCOPE_MESSAGE =
  "StorePilot doesn't have permission to add files to disputes in this store yet. " +
  "Download the packet and upload it on the dispute page in Shopify instead.";

function isAccessDenied(error: unknown): boolean {
  if (!(error instanceof AdminApiError)) return false;
  try {
    return /ACCESS_DENIED|access scope/i.test(`${error.message} ${JSON.stringify(error.details)}`);
  } catch {
    return false;
  }
}

function userErrorText(errors: UserError[]): string {
  const byCode: Record<string, string> = {
    TOO_LARGE: "the file is too large",
    FILES_SIZE_EXCEEDED_LIMIT: "the files on this dispute together are over Shopify's 4 MB limit",
    TOO_MANY_PAGES: `the file has more than ${MAX_FILE_PAGES} pages`,
    UNSUPPORTED_TYPE: "Shopify doesn't take this file type",
    FILE_NOT_FOUND: "the upload didn't arrive, try again",
    EVIDENCE_UNDER_REVIEW: "the bank is already reviewing this dispute",
    EVIDENCE_ALREADY_ACCEPTED: "this dispute was already accepted",
    EVIDENCE_PAST_DUE_DATE: "the evidence deadline has passed",
  };
  return errors.map((e) => (e.code && byCode[e.code]) || e.message).join("; ");
}

/**
 * Attaches the packet to the dispute's evidence in Shopify. Saves, never
 * submits. Throws UserFacingError with a message for the merchant.
 */
export async function attachPacket(
  ctx: StoreContext,
  disputeId: string,
  opts: { upload?: Uploader; now?: Date } = {},
): Promise<AttachResult> {
  if (!attachPacketEnabled()) throw new UserFacingError("Attaching the packet to Shopify is turned off on this server.");
  const now = opts.now ?? new Date();

  // Same claim as Submit / Save to Shopify, so an attach never races a submission.
  const claim = await acquireLease(submitClaimName(disputeId), { ttlMs: SUBMIT_CLAIM_TTL_MS });
  if (!claim) throw new UserFacingError("StorePilot is still sending this dispute to Shopify. Wait a moment and try again.");
  try {
    let packet: Awaited<ReturnType<typeof packetPdfFor>>;
    try {
      packet = await packetPdfFor(ctx, disputeId, now);
    } catch (error) {
      if (error instanceof PacketUnavailableError) throw new UserFacingError(error.message);
      throw error;
    }
    if (!packet) throw new UserFacingError("That dispute doesn't exist in this store.");
    const { row, model, pdf } = packet;
    const label = row.orderName ? `Order ${row.orderName}` : "Dispute";
    if (!row.evidenceId) throw new UserFacingError("Shopify hasn't opened an evidence form for this dispute yet. Sync and try again.");
    const locked = lockedReason(row, now);
    if (locked) throw new UserFacingError(locked);
    if (row.submissionPending) throw new UserFacingError(PENDING);

    const pages = (await PDFDocument.load(pdf)).getPageCount();
    if (pages > MAX_FILE_PAGES) {
      throw new UserFacingError(
        `The packet has ${pages} pages and Shopify takes at most ${MAX_FILE_PAGES} per file. ` +
          "Download it and upload the pages that matter on the dispute page in Shopify.",
      );
    }

    const v = { apiVersion: ATTACH_API_VERSION };
    let replaced = 0;
    try {
      // 1. What's on the evidence already: an earlier copy is replaced, and all files must stay under 4 MB.
      const current = await ctx.admin.graphql<{
        disputeEvidence: { id: string; submitted: boolean; disputeFileUploads: FileUpload[] } | null;
      }>(DISPUTE_EVIDENCE_FILES_QUERY, { id: row.evidenceId }, v);
      const evidence = current.disputeEvidence;
      if (!evidence) throw new UserFacingError("Shopify couldn't find the evidence form for this dispute. Sync and try again.");
      if (evidence.id !== row.evidenceId || typeof evidence.submitted !== "boolean") {
        throw new UserFacingError("Shopify did not confirm the evidence form. Check the dispute in Shopify.");
      }
      if (evidence.submitted) throw new UserFacingError("Evidence for this dispute was already submitted.");
      const replacing = evidence.disputeFileUploads.filter((f) => f.originalFileName === model.filename);
      const others = evidence.disputeFileUploads
        .filter((f) => !replacing.includes(f))
        .reduce((sum, f) => sum + (f.fileSize || 0), 0);
      if (others + pdf.byteLength >= MAX_DISPUTE_FILES_BYTES) {
        throw new UserFacingError(
          `The packet (${kb(pdf.byteLength)}) and the files already on this dispute (${kb(others)}) are over ` +
            "Shopify's 4 MB limit together. Remove a file on the dispute page in Shopify and try again.",
        );
      }

      // 2. A staged upload target for the PDF, and the bytes sent to it.
      const staged = await ctx.admin.graphql<{
        stagedUploadsCreate: { stagedTargets: StagedTarget[] | null; userErrors: UserError[] };
      }>(
        STAGED_UPLOADS_CREATE,
        {
          input: [
            {
              resource: "DISPUTE_FILE_UPLOAD",
              filename: model.filename,
              mimeType: PDF,
              httpMethod: "POST",
              fileSize: String(pdf.byteLength),
            },
          ],
        },
        v,
      );
      const target = staged.stagedUploadsCreate.stagedTargets?.[0];
      if (staged.stagedUploadsCreate.userErrors.length || !target?.url || !target.resourceUrl) {
        const why = userErrorText(staged.stagedUploadsCreate.userErrors) || "no upload target came back";
        throw new UserFacingError(`Shopify didn't accept the upload: ${why}.`);
      }
      await (opts.upload ?? uploaderFor(ctx.admin))(target, { bytes: pdf, filename: model.filename, mimeType: PDF });

      // 3. Add it to the evidence. No submitEvidence: this saves, the merchant submits.
      const input: Record<string, unknown> = {
        uploadedFiles: [{ originalSource: target.resourceUrl, originalFileName: model.filename, disputeEvidenceFileType: "UNCATEGORIZED_FILE" }],
      };
      if (replacing.length) input.deletedFileIds = replacing.map((f) => f.id);
      replaced = replacing.length;
      const updated = await ctx.admin.graphql<{
        disputeEvidenceUpdate: { disputeEvidence: { id: string; submitted: boolean; disputeFileUploads: FileUpload[] } | null; userErrors: UserError[] };
      }>(DISPUTE_EVIDENCE_ATTACH_FILE, { id: row.evidenceId, input }, { ...v, retryThrottled: false });
      const errors = updated.disputeEvidenceUpdate.userErrors;
      if (errors.length) {
        const why = userErrorText(errors);
        await logActivity(ctx.shop.id, "error", `${label}: Shopify didn't take the evidence packet: ${why}`, {
          disputeId: row.id,
          actor: ctx.actor,
        });
        throw new UserFacingError(`Shopify didn't take the packet: ${why}.`);
      }
      const saved = updated.disputeEvidenceUpdate.disputeEvidence;
      const files = saved?.disputeFileUploads;
      if (
        saved?.id !== row.evidenceId || saved.submitted !== false ||
        !Array.isArray(files) ||
        !files.some((file) => file.id && file.originalFileName === model.filename &&
          !evidence.disputeFileUploads.some((old) => old.id === file.id)) ||
        replacing.some((old) => files.some((file) => file.id === old.id))
      ) {
        throw new UserFacingError("Shopify didn't confirm the packet attachment. Check the files on the dispute in Shopify.");
      }
    } catch (error) {
      if (isAccessDenied(error)) throw new UserFacingError(NO_SCOPE_MESSAGE);
      throw error;
    }

    await logActivity(
      ctx.shop.id,
      "saved",
      `${label}: evidence packet (${model.filename}, ${pages} pages, ${kb(pdf.byteLength)}) attached to the dispute in Shopify` +
        `${replaced ? ", replacing the earlier copy" : ""}. Not submitted.`,
      { disputeId: row.id, actor: ctx.actor, meta: { filename: model.filename, bytes: pdf.byteLength, pages, replaced } },
    );
    return { filename: model.filename, bytes: pdf.byteLength, pages, replaced };
  } finally {
    await claim.release().catch((error) => console.error(`[attach] releasing the claim on ${disputeId} failed`, error));
  }
}

function kb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The route action: attach, and answer in the shape the dispute page shows. */
export async function attachPacketAction(ctx: StoreContext, disputeId: string): Promise<ActionResult> {
  try {
    const result = await attachPacket(ctx, disputeId);
    const replaced = result.replaced ? " It replaced the earlier copy." : "";
    return {
      ok: true,
      message: `Packet attached to the dispute in Shopify.${replaced} It goes to the bank when you submit your response.`,
    };
  } catch (error) {
    return { ok: false, error: messageOf(error, { intent: "attach_packet", shop: ctx.shop.domain, disputeId }) };
  }
}
