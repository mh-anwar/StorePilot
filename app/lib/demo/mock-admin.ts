// An in-memory Shopify Admin GraphQL API that answers the operations in
// ../shopify/queries.ts (including the 2027-01 dispute file uploads, with
// staged uploads taken by receiveStagedUpload). The demo store runs on it, and the tests use it both
// directly (as an AdminClient) and behind a fake `fetch` for the end-to-end
// install flow. It enforces the same rules Shopify does where they matter to
// us: unknown evidence ids and second submissions are rejected.

import { AdminApiError, type AdminCallOptions, type AdminClient } from "../shopify/admin-client";
import type { DisputeWebhookPayload, RawDispute, RawOrder, RawOrderExtras, RawShop } from "../shopify/normalize";
import { demoDisputes, demoOrderExtras, demoOrders, demoShop } from "./fixtures";

type ExtraKey = keyof RawOrderExtras;

/** Operation name -> the optional pack part it reads (see ORDER_*_QUERY). */
const EXTRA_OPERATIONS: Record<string, ExtraKey> = {
  StorePilotOrderHistory: "history",
  StorePilotOrderRisk: "risk",
  StorePilotOrderJourney: "journey",
  StorePilotOrderTimeline: "timeline",
  StorePilotFulfillmentEvents: "fulfillmentEvents",
  StorePilotOrderReturns: "returns",
};

export interface MockAdminOptions {
  now?: Date;
  disputes?: RawDispute[];
  orders?: Record<string, RawOrder>;
  /** Optional pack parts per order id. Orders without an entry get empty defaults. */
  extras?: Record<string, RawOrderExtras>;
  shop?: RawShop;
  /**
   * Optional parts that answer with an access-denied error, like a real store
   * missing the scope. Defaults to ["returns"]: the app doesn't request
   * read_returns yet, so production can't read returns either.
   */
  deniedExtras?: ExtraKey[];
  /** Called (and awaited) after evidence is submitted, with the evidence id. The demo counts it. */
  onSubmit?: (evidenceId: string) => void | Promise<void>;
  /**
   * Answer file adds/deletes with ACCESS_DENIED, like a store that hasn't
   * granted write_shopify_payments_dispute_file_uploads. Off by default: the
   * attach feature is behind ATTACH_PACKET, which is only turned on with the scope.
   */
  denyFileUploads?: boolean;
}

/** A file on dispute evidence, as StorePilotEvidenceFiles returns it. */
export interface MockDisputeFile {
  id: string;
  originalFileName: string;
  fileSize: number;
  fileType: string;
  disputeEvidenceType: string | null;
}

interface StagedFile {
  url: string;
  resourceUrl: string;
  filename: string;
  mimeType: string;
  /** Bytes received by receiveStagedUpload, or null before the upload. */
  size: number | null;
}

/** Shopify's limit for all files on one dispute together (REST DisputeFileUpload docs). */
const MAX_DISPUTE_FILES_BYTES = 4 * 1024 * 1024;
const DISPUTE_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);
/** First API version whose ShopifyPaymentsDisputeEvidenceUpdateInput has uploadedFiles / deletedFileIds. */
const FILE_INPUT_VERSION = "2027-01";

export interface StoredEvidence {
  input: Record<string, unknown>;
  submitted: boolean;
}

const clone = <T>(v: T): T => structuredClone(v);
const MAX_CALLS = 1000;

export class MockShopifyAdmin implements AdminClient {
  readonly __storepilot = true;
  calls: Array<{ operation: string; variables: Record<string, unknown>; apiVersion?: string }> = [];
  evidence = new Map<string, StoredEvidence>();
  /** Files on each evidence id. */
  files = new Map<string, MockDisputeFile[]>();
  private staged = new Map<string, StagedFile>();
  private fileSeq = 0;
  private denyFileUploads: boolean;
  private disputes: RawDispute[];
  private orders: Record<string, RawOrder>;
  private extras: Record<string, RawOrderExtras>;
  private deniedExtras: Set<ExtraKey>;
  private shop: RawShop;
  private now: () => Date;
  private onSubmit?: (evidenceId: string) => void | Promise<void>;

  constructor(opts: MockAdminOptions = {}) {
    this.onSubmit = opts.onSubmit;
    this.denyFileUploads = Boolean(opts.denyFileUploads);
    const now = opts.now;
    this.now = () => now ?? new Date();
    this.disputes = clone(opts.disputes ?? demoDisputes(now));
    this.orders = clone(opts.orders ?? demoOrders(now));
    this.extras = clone(opts.extras ?? (opts.orders ? {} : demoOrderExtras(now)));
    this.deniedExtras = new Set(opts.deniedExtras ?? ["returns"]);
    this.shop = clone(opts.shop ?? demoShop());
    for (const d of this.disputes) {
      if (d.disputeEvidence) {
        this.evidence.set(d.disputeEvidence.id, { input: {}, submitted: Boolean(d.disputeEvidence.submitted) });
      }
    }
  }

  async graphql<T = unknown>(query: string, variables: Record<string, unknown> = {}, options: AdminCallOptions = {}): Promise<T> {
    const operation = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "anonymous";
    this.calls.push({ operation, variables: clone(variables), ...(options.apiVersion ? { apiVersion: options.apiVersion } : {}) });
    // The public demo keeps one instance for hours; don't let the call log grow without limit.
    if (this.calls.length > MAX_CALLS) this.calls.splice(0, this.calls.length - MAX_CALLS / 2);
    const result = this.execute(operation, variables, options);
    if (operation === "StorePilotEvidenceUpdate" && variables.input && (variables.input as Record<string, unknown>).submitEvidence === true) {
      const update = (result as { disputeEvidenceUpdate: { userErrors: unknown[] } }).disputeEvidenceUpdate;
      if (update.userErrors.length === 0) await this.onSubmit?.(String(variables.id));
    }
    return result as T;
  }

  /** Same as graphql() but returns the full `{data}` / `{errors}` body, for the fake fetch. */
  async respond(query: string, variables: Record<string, unknown> = {}) {
    try {
      return { data: await this.graphql(query, variables) };
    } catch (error) {
      return { errors: [{ message: (error as Error).message }] };
    }
  }

  private execute(operation: string, v: Record<string, unknown>, options: AdminCallOptions = {}): unknown {
    switch (operation) {
      case "StorePilotDisputes": {
        const sorted = [...this.disputes].sort((a, b) => b.initiatedAt.localeCompare(a.initiatedAt));
        const first = Number(v.first ?? 50);
        const start = v.after ? Number(v.after) + 1 : 0;
        const page = sorted.slice(start, start + first);
        const end = start + page.length - 1;
        return {
          disputes: {
            edges: page.map((node, i) => ({ cursor: String(start + i), node: clone(node) })),
            pageInfo: { hasNextPage: end < sorted.length - 1, endCursor: page.length ? String(end) : null },
          },
        };
      }
      case "StorePilotDispute":
        return { dispute: clone(this.getDispute(String(v.id)) ?? null) };
      case "StorePilotOrderEvidence":
        return { order: clone(this.orders[String(v.id)] ?? null) };
      case "StorePilotShop":
        return { shop: clone(this.shop) };
      case "StorePilotEvidenceUpdate":
        return { disputeEvidenceUpdate: this.updateEvidence(String(v.id), (v.input ?? {}) as Record<string, unknown>) };
      case "StorePilotEvidenceFiles":
        return { disputeEvidence: this.evidenceFiles(String(v.id)) };
      case "StorePilotStagedUploadsCreate":
        return { stagedUploadsCreate: this.stageUploads((v.input ?? []) as Array<Record<string, unknown>>) };
      case "StorePilotEvidenceAttachFile":
        return { disputeEvidenceUpdate: this.attachFiles(String(v.id), (v.input ?? {}) as Record<string, unknown>, options) };
      default: {
        const extra = EXTRA_OPERATIONS[operation];
        if (extra) return this.orderExtra(extra, String(v.id));
        throw new AdminApiError(`MockShopifyAdmin: unsupported operation ${operation}`);
      }
    }
  }

  private orderExtra(key: ExtraKey, id: string) {
    if (this.deniedExtras.has(key)) {
      throw new AdminApiError(`Access denied for ${key} field.`, [{ extensions: { code: "ACCESS_DENIED" } }]);
    }
    const order = this.orders[id];
    if (!order) return { order: null };
    const given = this.extras[id]?.[key];
    return { order: { id, ...clone(given ?? this.defaultExtra(key, order)) } };
  }

  /** What Shopify returns for an order with nothing special about it. */
  private defaultExtra(key: ExtraKey, order: RawOrder): NonNullable<RawOrderExtras[ExtraKey]> {
    switch (key) {
      case "history": {
        const customer = order.customer;
        if (!customer) return { customer: null };
        const known = Object.values(this.orders)
          .filter((o) => o.customer?.id === customer.id)
          .map((o) => ({
            id: o.id,
            createdAt: o.createdAt,
            cancelledAt: o.cancelledAt ?? null,
            displayFinancialStatus: o.displayFinancialStatus ?? "PAID",
            displayFulfillmentStatus: o.fulfillments.length ? "FULFILLED" : "UNFULFILLED",
            disputes: this.disputes.filter((d) => d.order?.id === o.id).map((d) => ({ id: d.id, status: d.status })),
          }));
        // numberOfOrders counts orders this mock doesn't hold; stand them in as
        // ordinary paid, fulfilled orders placed before the account's first known one.
        const missing = Math.max(0, Number(customer.numberOfOrders ?? 0) - known.length);
        const placedAt = (i: number) =>
          customer.createdAt
            ? Date.parse(customer.createdAt) + (i + 1) * 3_600_000
            : Date.parse(order.createdAt) - (i + 1) * 86_400_000;
        for (let i = 0; i < missing; i++) {
          known.push({
            id: `${customer.id.replace("Customer", "Order")}-prior-${i + 1}`,
            createdAt: new Date(placedAt(i)).toISOString(),
            cancelledAt: null,
            displayFinancialStatus: "PAID",
            displayFulfillmentStatus: "FULFILLED",
            disputes: [],
          });
        }
        return { customer: { id: customer.id, orders: { nodes: known } } };
      }
      case "risk":
        return { risk: { recommendation: "NONE", assessments: [] } };
      case "journey":
        return { customerJourneySummary: null };
      case "timeline":
        return { events: { nodes: [] } };
      case "fulfillmentEvents":
        return {
          fulfillments: order.fulfillments
            .filter((f) => f.id)
            .map((f) => ({ id: f.id!, estimatedDeliveryAt: null, inTransitAt: null, events: { nodes: [] } })),
        };
      case "returns":
        return { returns: { nodes: [] } };
    }
  }

  /** Lets a test grant or revoke an optional part, like a merchant approving a scope. */
  setDeniedExtras(keys: ExtraKey[]) {
    this.deniedExtras = new Set(keys);
  }

  private updateEvidence(id: string, input: Record<string, unknown>) {
    const stored = this.evidence.get(id);
    const dispute = this.disputes.find((d) => d.disputeEvidence?.id === id);
    if (!stored || !dispute) {
      return { disputeEvidence: null, userErrors: [{ field: ["id"], message: "Dispute evidence not found" }] };
    }
    if (stored.submitted || dispute.evidenceSentOn) {
      return {
        disputeEvidence: { id, submitted: true },
        userErrors: [{ field: null, message: "Evidence has already been submitted" }],
      };
    }
    if (dispute.status !== "NEEDS_RESPONSE") {
      return { disputeEvidence: { id, submitted: false }, userErrors: [{ field: null, message: "Dispute is not open" }] };
    }
    const { submitEvidence, ...fields } = input;
    stored.input = { ...stored.input, ...clone(fields) };
    if (submitEvidence === true) {
      stored.submitted = true;
      dispute.evidenceSentOn = this.now().toISOString();
      dispute.status = "UNDER_REVIEW";
      if (dispute.disputeEvidence) dispute.disputeEvidence.submitted = true;
    }
    return { disputeEvidence: { id, submitted: stored.submitted }, userErrors: [] };
  }

  private evidenceFiles(id: string) {
    const stored = this.evidence.get(id);
    if (!stored) return null;
    return { id, submitted: stored.submitted, disputeFileUploads: clone(this.files.get(id) ?? []) };
  }

  private stageUploads(inputs: Array<Record<string, unknown>>) {
    const stagedTargets = inputs.map((input) => {
      const n = ++this.fileSeq;
      const filename = String(input.filename ?? "file");
      const key = `tmp/${n}/${filename}`;
      const target: StagedFile = {
        url: `https://mock-staged-uploads.storepilot.test/upload/${n}`,
        resourceUrl: `https://mock-staged-uploads.storepilot.test/${key}`,
        filename,
        mimeType: String(input.mimeType ?? ""),
        size: null,
      };
      this.staged.set(target.resourceUrl, target);
      return {
        url: target.url,
        resourceUrl: target.resourceUrl,
        parameters: [
          { name: "key", value: key },
          { name: "Content-Type", value: target.mimeType },
        ],
      };
    });
    return { stagedTargets, userErrors: [] };
  }

  /** Stands in for the POST of the file to a staged target's url. */
  async receiveStagedUpload(url: string, parameters: Array<{ name: string; value: string }>, bytes: Uint8Array) {
    const target = [...this.staged.values()].find((t) => t.url === url);
    const key = parameters.find((p) => p.name === "key")?.value;
    if (!target || !key || !target.resourceUrl.endsWith(key)) throw new Error(`MockShopifyAdmin: no staged upload at ${url}`);
    target.size = bytes.byteLength;
  }

  /** disputeEvidenceUpdate with uploadedFiles / deletedFileIds (2027-01). Never submits. */
  private attachFiles(id: string, input: Record<string, unknown>, options: AdminCallOptions) {
    const uploaded = (input.uploadedFiles ?? []) as Array<Record<string, unknown>>;
    const deleted = (input.deletedFileIds ?? []) as string[];
    if ((input.uploadedFiles !== undefined || input.deletedFileIds !== undefined) && (options.apiVersion ?? "") < FILE_INPUT_VERSION) {
      throw new AdminApiError(
        `Variable $input of type ShopifyPaymentsDisputeEvidenceUpdateInput! was provided invalid value for uploadedFiles (Field is not defined on ShopifyPaymentsDisputeEvidenceUpdateInput)`,
      );
    }
    if (this.denyFileUploads) {
      throw new AdminApiError(
        "Access denied for uploadedFiles field. Required access: `write_shopify_payments_dispute_file_uploads` access scope.",
        [{ extensions: { code: "ACCESS_DENIED" } }],
      );
    }
    const stored = this.evidence.get(id);
    const dispute = this.disputes.find((d) => d.disputeEvidence?.id === id);
    const error = (code: string, message: string, field: string[] | null = null) => ({
      disputeEvidence: stored ? this.evidenceFiles(id) : null,
      userErrors: [{ field, message, code }],
    });
    if (!stored || !dispute) return error("DISPUTE_EVIDENCE_NOT_FOUND", "Dispute evidence could not be found.", ["id"]);
    if (stored.submitted || dispute.evidenceSentOn) return error("EVIDENCE_UNDER_REVIEW", "The provider is reviewing the dispute.");
    if (dispute.status !== "NEEDS_RESPONSE") return error("EVIDENCE_ALREADY_ACCEPTED", "Evidence already accepted.");
    const current = this.files.get(id) ?? [];
    const unknown = deleted.filter((fid) => !current.some((f) => f.id === fid));
    if (unknown.length) return error("INVALID", `File upload ${unknown[0]} does not exist.`, ["input", "deletedFileIds"]);
    const kept = current.filter((f) => !deleted.includes(f.id));
    const added: MockDisputeFile[] = [];
    for (const [i, file] of uploaded.entries()) {
      const staged = this.staged.get(String(file.originalSource));
      if (!staged || staged.size === null) return error("FILE_NOT_FOUND", "File upload failed. Please try again.", ["input", "uploadedFiles", String(i)]);
      if (!DISPUTE_FILE_TYPES.has(staged.mimeType)) return error("UNSUPPORTED_TYPE", "File type is not valid.", ["input", "uploadedFiles", String(i)]);
      added.push({
        id: `gid://shopify/ShopifyPaymentsDisputeFileUpload/${++this.fileSeq}`,
        originalFileName: String(file.originalFileName),
        fileSize: staged.size,
        fileType: staged.mimeType,
        disputeEvidenceType: file.disputeEvidenceFileType ? String(file.disputeEvidenceFileType) : null,
      });
    }
    const total = [...kept, ...added].reduce((sum, f) => sum + f.fileSize, 0);
    if (total >= MAX_DISPUTE_FILES_BYTES) return error("FILES_SIZE_EXCEEDED_LIMIT", "Combined files size is too large.");
    for (const file of uploaded) this.staged.delete(String(file.originalSource));
    this.files.set(id, [...kept, ...added]);
    return { disputeEvidence: this.evidenceFiles(id), userErrors: [] };
  }

  getDispute(id: string): RawDispute | undefined {
    return this.disputes.find((d) => d.id === id);
  }

  /** Simulates Shopify opening a new dispute. */
  addDispute(dispute: RawDispute, order: RawOrder, extras?: RawOrderExtras) {
    this.disputes.push(clone(dispute));
    this.orders[order.id] = clone(order);
    if (extras) this.extras[order.id] = clone(extras);
    if (dispute.disputeEvidence) this.evidence.set(dispute.disputeEvidence.id, { input: {}, submitted: false });
  }

  /** Simulates the bank's decision. */
  setStatus(id: string, status: string, finalizedOn: string | null = this.now().toISOString()) {
    const d = this.getDispute(id);
    if (!d) throw new Error(`no dispute ${id}`);
    d.status = status;
    if (["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"].includes(status)) d.finalizedOn = finalizedOn;
  }

  setShop(shop: RawShop) {
    this.shop = clone(shop);
  }
}

/** The REST-shaped body Shopify posts for disputes/create and disputes/update. */
export function webhookPayloadFor(d: RawDispute): DisputeWebhookPayload {
  const numericId = d.id.split("/").pop()!;
  return {
    id: Number(numericId),
    admin_graphql_api_id: d.id,
    order_id: d.order ? Number(d.order.id.split("/").pop()) : null,
    type: d.type.toLowerCase(),
    amount: d.amount.amount,
    currency: d.amount.currencyCode,
    reason: d.reasonDetails.reason.toLowerCase(),
    network_reason_code: d.reasonDetails.networkReasonCode ?? null,
    status: d.status.toLowerCase(),
    evidence_due_by: d.evidenceDueBy ?? null,
    evidence_sent_on: d.evidenceSentOn ?? null,
    finalized_on: d.finalizedOn ?? null,
    initiated_at: d.initiatedAt,
  };
}
