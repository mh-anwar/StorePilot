// "Attach to Shopify dispute": the packet PDF goes onto the dispute's evidence
// through a staged upload, only with ATTACH_PACKET=on, only on Admin API
// 2027-01, scoped to the store, and it never submits.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPack } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import {
  attachPacket,
  attachPacketAction,
  attachPacketStatus,
  postToStagedTarget,
  type StagedTarget,
} from "../../app/lib/disputes/attach.server";
import { demoContext, resetAllDemoStores } from "../../app/lib/demo/demo.server";
import { action as demoAction, loader as demoLoader } from "../../app/routes/demo.disputes.$id.attach-packet";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";
import type { MockAdminOptions } from "../../app/lib/demo/mock-admin";

const ATTACH_OPS = ["StorePilotEvidenceFiles", "StorePilotStagedUploadsCreate", "StorePilotEvidenceAttachFile"];

beforeEach(async () => {
  await resetDb();
  process.env.ATTACH_PACKET = "on";
});
afterEach(() => {
  delete process.env.ATTACH_PACKET;
});

async function setup(opts: { domain?: string; admin?: MockAdminOptions; pack?: boolean } = {}) {
  const ctx = await makeStore({ domain: opts.domain ?? "a.myshopify.com", plan: "growth", admin: opts.admin });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1041" } });
  if (opts.pack !== false) await buildPack(ctx, d.id);
  ctx.admin.calls = [];
  return { ctx, d, evidenceId: d.evidenceId! };
}

describe("ATTACH_PACKET off (the default)", () => {
  it("hides the button and refuses to attach, without calling Shopify", async () => {
    delete process.env.ATTACH_PACKET;
    const { ctx, d } = await setup();
    expect(await attachPacketStatus(ctx, d.id)).toEqual({ enabled: false, canAttach: false, reason: null });
    const result = await attachPacketAction(ctx, d.id);
    expect(result).toEqual({ ok: false, error: "Attaching the packet to Shopify is turned off on this server." });
    expect(ctx.admin.calls).toEqual([]);
  });
});

describe("attaching the packet", () => {
  it("stages, uploads and adds the PDF to the evidence on 2027-01, without submitting", async () => {
    const { ctx, d, evidenceId } = await setup();
    expect(await attachPacketStatus(ctx, d.id)).toEqual({ enabled: true, canAttach: true, reason: null });

    const result = await attachPacketAction(ctx, d.id);
    expect(result).toEqual({
      ok: true,
      message: "Packet attached to the dispute in Shopify. It goes to the bank when you submit your response.",
    });

    expect(ctx.admin.calls.map((c) => c.operation)).toEqual(ATTACH_OPS);
    for (const call of ctx.admin.calls) expect(call.apiVersion).toBe("2027-01");
    const staged = ctx.admin.calls[1].variables.input as Array<Record<string, unknown>>;
    expect(staged).toEqual([
      expect.objectContaining({ resource: "DISPUTE_FILE_UPLOAD", filename: "evidence-1041.pdf", mimeType: "application/pdf" }),
    ]);
    const update = ctx.admin.calls[2].variables as { id: string; input: Record<string, unknown> };
    expect(update.id).toBe(evidenceId);
    expect(update.input).not.toHaveProperty("submitEvidence");
    expect(update.input).not.toHaveProperty("deletedFileIds");

    const files = ctx.admin.files.get(evidenceId)!;
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ originalFileName: "evidence-1041.pdf", fileType: "application/pdf", disputeEvidenceType: "UNCATEGORIZED_FILE" });
    expect(files[0].fileSize).toBeGreaterThan(1000);

    // Saved, not submitted: in Shopify and in StorePilot.
    expect(ctx.admin.evidence.get(evidenceId)!.submitted).toBe(false);
    const row = await prisma.dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.evidenceSentOn).toBeNull();
    expect(row.status).toBe("NEEDS_RESPONSE");
    const activity = await prisma.activity.findFirstOrThrow({ where: { disputeId: d.id, kind: "saved" } });
    expect(activity.message).toMatch(/^Order #1041: evidence packet \(evidence-1041\.pdf, \d+ pages, \d+ KB\) attached to the dispute in Shopify\. Not submitted\.$/);
    expect(activity.actor).toBe("owner@example.com");
  });

  it("does not report an unchanged file list as a successful replacement", async () => {
    const { ctx, d, evidenceId } = await setup();
    await attachPacket(ctx, d.id);
    const original = ctx.admin.graphql.bind(ctx.admin);
    ctx.admin.graphql = async (query, variables, options) => {
      if (query.includes("StorePilotEvidenceAttachFile")) {
        return { disputeEvidenceUpdate: {
          disputeEvidence: { id: evidenceId, submitted: false, disputeFileUploads: ctx.admin.files.get(evidenceId) },
          userErrors: [],
        } } as never;
      }
      return original(query, variables, options);
    };
    expect(await attachPacketAction(ctx, d.id)).toMatchObject({ ok: false, error: expect.stringMatching(/didn't confirm/) });
    expect(await prisma.activity.count({ where: { disputeId: d.id, kind: "saved" } })).toBe(1);
  });

  it("blocks attachment while a previous submission is unresolved", async () => {
    const { ctx, d } = await setup();
    await prisma.dispute.update({ where: { id: d.id }, data: { submissionPending: true } });
    expect((await attachPacketStatus(ctx, d.id)).canAttach).toBe(false);
    expect(await attachPacketAction(ctx, d.id)).toMatchObject({ ok: false, error: expect.stringMatching(/pending submission/) });
    expect(ctx.admin.calls).toEqual([]);
  });

  it("replaces its earlier copy instead of piling up files", async () => {
    const { ctx, d, evidenceId } = await setup();
    await attachPacket(ctx, d.id);
    const first = ctx.admin.files.get(evidenceId)![0];
    ctx.admin.calls = [];

    const second = await attachPacket(ctx, d.id);
    expect(second.replaced).toBe(1);
    const update = ctx.admin.calls[2].variables as { input: { deletedFileIds?: string[] } };
    expect(update.input.deletedFileIds).toEqual([first.id]);
    const files = ctx.admin.files.get(evidenceId)!;
    expect(files).toHaveLength(1);
    expect(files[0].id).not.toBe(first.id);
    expect((await attachPacketAction(ctx, d.id)).ok && "ok").toBe("ok");
  });

  it("keeps the merchant's other files and refuses when all files would pass 4 MB", async () => {
    const { ctx, d, evidenceId } = await setup();
    const big = { id: "gid://shopify/ShopifyPaymentsDisputeFileUpload/9", originalFileName: "photos.pdf", fileSize: 4 * 1024 * 1024 - 100, fileType: "application/pdf", disputeEvidenceType: "UNCATEGORIZED_FILE" };
    ctx.admin.files.set(evidenceId, [big]);
    const result = await attachPacketAction(ctx, d.id);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/over Shopify's 4 MB limit together/);
    // Nothing was uploaded and the merchant's file is untouched.
    expect(ctx.admin.calls.map((c) => c.operation)).toEqual(["StorePilotEvidenceFiles"]);
    expect(ctx.admin.files.get(evidenceId)).toEqual([big]);
  });

  it("explains the missing permission when the store hasn't granted file uploads", async () => {
    const { ctx, d } = await setup({ admin: { denyFileUploads: true } });
    const result = await attachPacketAction(ctx, d.id);
    expect(result).toEqual({
      ok: false,
      error:
        "StorePilot doesn't have permission to add files to disputes in this store yet. " +
        "Download the packet and upload it on the dispute page in Shopify instead.",
    });
  });

  it("only attaches the store's own, open disputes that have a pack", async () => {
    const a = await setup({ domain: "a.myshopify.com" });
    const b = await setup({ domain: "b.myshopify.com" });
    // Another store's dispute looks like a missing one.
    expect(await attachPacketAction(a.ctx, b.d.id)).toEqual({ ok: false, error: "That dispute doesn't exist in this store." });
    expect((await attachPacketStatus(a.ctx, b.d.id)).canAttach).toBe(false);
    expect(a.ctx.admin.calls).toEqual([]);
    expect(b.ctx.admin.calls).toEqual([]);

    // Already submitted.
    await prisma.dispute.update({ where: { id: a.d.id }, data: { evidenceSentOn: new Date() } });
    expect(await attachPacketStatus(a.ctx, a.d.id)).toEqual({
      enabled: true,
      canAttach: false,
      reason: "Evidence for this dispute was already submitted.",
    });
    expect(await attachPacketAction(a.ctx, a.d.id)).toEqual({ ok: false, error: "Evidence for this dispute was already submitted." });

    // No pack yet.
    await resetDb();
    const c = await setup({ pack: false });
    expect((await attachPacketStatus(c.ctx, c.d.id)).reason).toBe("Build the evidence pack first.");
    const noPack = await attachPacketAction(c.ctx, c.d.id);
    expect(noPack.ok).toBe(false);
    expect(c.ctx.admin.calls).toEqual([]);
  });

  it("says so when Shopify rejects the file", async () => {
    const { ctx, d, evidenceId } = await setup();
    // The upload never reaches the staged target.
    const result = await attachPacket(ctx, d.id, { upload: async () => {} }).catch((e: Error) => e);
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Shopify didn't take the packet: the upload didn't arrive, try again.");
    expect(ctx.admin.files.get(evidenceId) ?? []).toEqual([]);
    expect(await prisma.activity.count({ where: { disputeId: d.id, kind: "error" } })).toBe(1);
  });
});

describe("the staged upload POST", () => {
  const target: StagedTarget = {
    url: "https://uploads.example.test/bucket",
    resourceUrl: "https://uploads.example.test/tmp/1/evidence.pdf",
    parameters: [
      { name: "key", value: "tmp/1/evidence.pdf" },
      { name: "policy", value: "abc" },
    ],
  };
  const file = { bytes: new Uint8Array([37, 80, 68, 70]), filename: "evidence.pdf", mimeType: "application/pdf" };

  it("sends Shopify's fields first and the file last", async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    await postToStagedTarget(fakeFetch)(target, file);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(target.url);
    expect(sent[0].init.method).toBe("POST");
    const form = sent[0].init.body as FormData;
    expect([...form.keys()]).toEqual(["key", "policy", "file"]);
    const blob = form.get("file") as File;
    expect(blob.name).toBe("evidence.pdf");
    expect(blob.type).toBe("application/pdf");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(file.bytes);
  });

  it("turns a refused upload into a message for the merchant", async () => {
    const fakeFetch = (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch;
    await expect(postToStagedTarget(fakeFetch)(target, file)).rejects.toThrow(
      "Shopify's file storage didn't take the packet (HTTP 403). Try again in a minute.",
    );
  });
});

describe("demo twin", () => {
  const VISITOR = "0123456789abcdef0123456789abcdef";
  const req = (id: string, method = "GET") =>
    new Request(`http://app.test/demo/disputes/${id}/attach-packet`, { method, headers: { Cookie: `sp_demo=${VISITOR}` } });

  beforeEach(resetAllDemoStores);

  it("attaches in the visitor's demo store", async () => {
    const ctx = await demoContext(req("x"));
    const d = await prisma.dispute.findFirstOrThrow({
      where: { shopId: ctx.shop.id, status: "NEEDS_RESPONSE", snapshot: { not: null }, evidenceId: { not: null } },
    });
    const status = await (await demoLoader({ request: req(d.id), params: { id: d.id }, context: {} } as never)).json();
    expect(status).toEqual({ enabled: true, canAttach: true, reason: null });
    const res = await demoAction({ request: req(d.id, "POST"), params: { id: d.id }, context: {} } as never);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});

describe("per-call API version (admin-client)", () => {
  it("sends apiVersion only when a call asks for it", async () => {
    const { fromShopifyAdmin } = await import("../../app/lib/shopify/admin-client");
    const seen: unknown[] = [];
    const client = fromShopifyAdmin({
      async graphql(_query, options) {
        seen.push(options);
        return new Response(JSON.stringify({ data: { ok: 1 } }));
      },
    });
    await client.graphql("query { ok }", { a: 1 });
    await client.graphql("query { ok }", { a: 2 }, { apiVersion: "2027-01" });
    expect(seen).toEqual([{ variables: { a: 1 } }, { variables: { a: 2 }, apiVersion: "2027-01" }]);
  });
});
