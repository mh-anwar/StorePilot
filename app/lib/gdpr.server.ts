// Mandatory privacy webhooks. Customer PII only ever lives inside a dispute's
// evidence pack (the order snapshot) and its drafts, so that's what we export
// or scrub. Requests are recorded without the customer's contact details.

import type { Dispute } from "@prisma/client";
import prisma from "../db.server";
import { logActivity } from "./context.server";
import { acquireLease } from "./job-lock.server";
import { assessmentOf, draftView, snapshotOf } from "./disputes/records.server";
import type { Assessment, OrderSnapshot } from "./disputes/types";

export type ComplianceTopic = "CUSTOMERS_DATA_REQUEST" | "CUSTOMERS_REDACT" | "SHOP_REDACT";

interface CustomerPayload {
  shop_domain?: string;
  customer?: { id?: number | string; email?: string; phone?: string };
  orders_requested?: Array<number | string>;
  orders_to_redact?: Array<number | string>;
  data_request?: { id?: number | string };
}

const orderGid = (id: number | string) => (String(id).startsWith("gid://") ? String(id) : `gid://shopify/Order/${id}`);
const customerGid = (id: number | string) =>
  String(id).startsWith("gid://") ? String(id) : `gid://shopify/Customer/${id}`;

/** Delivery details from the webhook headers. */
export interface ComplianceDelivery {
  /** X-Shopify-Webhook-Id: the same on every retry of one delivery. */
  webhookId?: string | null;
  /** X-Shopify-Triggered-At: when Shopify raised the event. */
  triggeredAt?: string | Date | null;
}

/** What we keep about the request itself: ids only, never email/phone. */
function strippedPayload(payload: CustomerPayload, dedupeKey: string | null = null) {
  return JSON.stringify({
    customerId: payload.customer?.id ?? null,
    orders: payload.orders_requested ?? payload.orders_to_redact ?? [],
    dataRequestId: payload.data_request?.id ?? null,
    ...(dedupeKey ? { dedupeKey } : {}),
  });
}

/**
 * Shopify retries a delivery it didn't see answered in time, and can send the
 * same data request twice. A data request carries its own id; otherwise the
 * webhook id identifies the delivery.
 */
function dedupeKeyFor(payload: CustomerPayload, delivery: ComplianceDelivery): string | null {
  if (payload.data_request?.id != null) return `data_request:${payload.data_request.id}`;
  if (delivery.webhookId) return `webhook:${delivery.webhookId}`;
  return null;
}

/** True when this request was already handled (or is being handled right now). */
async function alreadyHandled(shopDomain: string, topic: string, key: string | null): Promise<boolean> {
  if (!key) return false;
  const marker = JSON.stringify({ dedupeKey: key }).slice(1, -1); // "dedupeKey":"…"
  const seen = await prisma.gdprRequest.findFirst({ where: { shopDomain, topic, payload: { contains: marker } } });
  return Boolean(seen);
}

/**
 * Runs `work` once per request: two deliveries of the same request at once
 * are serialized on a short database lease, and the later one is skipped.
 */
async function once<T>(
  shopDomain: string,
  topic: string,
  key: string | null,
  work: () => Promise<T>,
): Promise<T | { duplicate: true }> {
  if (!key) return work();
  const lease = await acquireLease(`gdpr:${shopDomain}:${topic}:${key}`, { ttlMs: 5 * 60 * 1000 });
  if (!lease) {
    console.info(`[gdpr] ${topic} ${key} for ${shopDomain} is already being handled; skipping the duplicate`);
    return { duplicate: true };
  }
  try {
    if (await alreadyHandled(shopDomain, topic, key)) {
      console.info(`[gdpr] ${topic} ${key} for ${shopDomain} was already handled; skipping the duplicate`);
      return { duplicate: true };
    }
    return await work();
  } finally {
    await lease.release().catch((error) => console.error("[gdpr] releasing the lease failed", error));
  }
}

async function disputesForCustomer(shopDomain: string, payload: CustomerPayload): Promise<Dispute[]> {
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  if (!shop) return [];
  const orders = (payload.orders_requested ?? payload.orders_to_redact ?? []).map(orderGid);
  const customer = payload.customer?.id != null ? customerGid(payload.customer.id) : null;
  const or: object[] = [];
  if (customer) or.push({ customerId: customer });
  if (orders.length) or.push({ orderId: { in: orders } });
  if (!or.length) return [];
  return prisma.dispute.findMany({ where: { shopId: shop.id, OR: or } });
}

export async function handleDataRequest(shopDomain: string, payload: CustomerPayload, delivery: ComplianceDelivery = {}) {
  const key = dedupeKeyFor(payload, delivery);
  return once(shopDomain, "customers/data_request", key, () => dataRequest(shopDomain, payload, key));
}

async function dataRequest(shopDomain: string, payload: CustomerPayload, key: string | null) {
  const disputes = await disputesForCustomer(shopDomain, payload);
  const drafts = await prisma.evidenceDraft.findMany({
    where: { disputeId: { in: disputes.map((d) => d.id) } },
    orderBy: { version: "asc" },
  });
  const exportData = disputes.map((d) => ({
    dispute: d.shopifyId,
    order: d.orderName ?? d.orderId,
    reason: d.reason,
    status: d.status,
    evidencePack: snapshotOf(d),
    merchantNotes: d.evidenceNotes,
    responses: drafts.filter((x) => x.disputeId === d.id).map((x) => draftView(x).fields),
  }));
  const request = await prisma.gdprRequest.create({
    data: {
      shopDomain,
      topic: "customers/data_request",
      customerId: payload.customer?.id != null ? String(payload.customer.id) : null,
      payload: strippedPayload(payload, key),
      status: "completed",
      result: JSON.stringify({ disputes: exportData.length, data: exportData }),
      completedAt: new Date(),
    },
  });
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  if (shop) {
    await logActivity(
      shop.id,
      "gdpr",
      `Customer data request received: ${exportData.length} dispute${exportData.length === 1 ? "" : "s"} hold their data. Export is in Settings → Privacy requests.`,
    );
  }
  return request;
}

/** Removes the customer's personal data from an order snapshot, keeping the facts about the order. */
export function scrubSnapshot(s: OrderSnapshot): OrderSnapshot {
  return {
    ...s,
    customer: s.customer
      ? { ...s.customer, firstName: null, lastName: null, email: null }
      : null,
    billingAddress: null,
    shippingAddress: null,
    // The last four digits identify the customer's card; the brand and the
    // AVS/CVV results are about the payment, not the person.
    payment: { ...s.payment, browserIp: null, last4: null },
    // Tracking numbers lead back to an address; refund notes are free text.
    fulfillments: s.fulfillments.map((f) => ({
      ...f,
      trackingNumber: null,
      trackingUrl: null,
      // Scan locations trace the delivery address.
      events: f.events?.map((e) => ({ ...e, location: null, message: null })),
    })),
    refunds: s.refunds.map((r) => ({ ...r, note: null })),
    // Free text and visit URLs can quote the customer.
    email: s.email === undefined ? undefined : null,
    note: s.note === undefined ? undefined : null,
    customAttributes: s.customAttributes?.map((a) => ({ ...a, value: "" })),
    timeline: s.timeline?.map((e) => ({ ...e, message: "Erased." })),
    journey: s.journey
      ? { ...s.journey, firstVisit: null, lastVisit: null }
      : s.journey,
    // The counts stay (they're the pack's score); the list of the customer's
    // other orders (names, dates, same-IP/address matches) goes.
    customerHistory: s.customerHistory ? { ...s.customerHistory, recent: undefined } : s.customerHistory,
  };
}

const ERASED = "Erased on the customer's request.";

/** Keeps the score and recommendation, drops the per-item details (they quote the IP, tracking and so on). */
export function scrubAssessment(a: Assessment): Assessment {
  return { ...a, checklist: a.checklist.map((item) => ({ ...item, detail: ERASED })) };
}

export async function handleCustomerRedact(shopDomain: string, payload: CustomerPayload, delivery: ComplianceDelivery = {}) {
  const key = dedupeKeyFor(payload, delivery);
  const result = await once(shopDomain, "customers/redact", key, () => customerRedact(shopDomain, payload, key));
  return typeof result === "number" ? result : 0;
}

async function customerRedact(shopDomain: string, payload: CustomerPayload, key: string | null) {
  const disputes = await disputesForCustomer(shopDomain, payload);
  const now = new Date();
  for (const d of disputes) {
    const snapshot = snapshotOf(d);
    const assessment = assessmentOf(d);
    await prisma.dispute.update({
      where: { id: d.id },
      data: {
        snapshot: snapshot ? JSON.stringify(scrubSnapshot(snapshot)) : null,
        assessment: assessment ? JSON.stringify(scrubAssessment(assessment)) : null,
        evidenceNotes: null,
        redactedAt: now,
      },
    });
    // Drafts are free text that quote names and addresses: drop their content.
    await prisma.evidenceDraft.updateMany({
      where: { disputeId: d.id },
      data: { fields: JSON.stringify({ _notes: ["Content erased on the customer's request."] }) },
    });
  }
  // An earlier data-request export is a full copy of what we just erased.
  if (payload.customer?.id != null) {
    await prisma.gdprRequest.updateMany({
      where: { shopDomain, topic: "customers/data_request", customerId: String(payload.customer.id) },
      data: { result: JSON.stringify({ erased: true, note: ERASED }) },
    });
  }
  await prisma.gdprRequest.create({
    data: {
      shopDomain,
      topic: "customers/redact",
      customerId: payload.customer?.id != null ? String(payload.customer.id) : null,
      payload: strippedPayload(payload, key),
      status: "completed",
      result: JSON.stringify({ disputesRedacted: disputes.length }),
      completedAt: now,
    },
  });
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  if (shop && disputes.length) {
    await logActivity(shop.id, "gdpr", `Erased a customer's data from ${disputes.length} evidence pack${disputes.length === 1 ? "" : "s"} on their request.`);
  }
  return disputes.length;
}

/** Shopify sends shop/redact 48 hours after the uninstall it is about. */
export const SHOP_REDACT_DELAY_MS = 48 * 60 * 60 * 1000;
/** Slack for delivery delays and clock differences. */
const REDACT_SLACK_MS = 60 * 60 * 1000;

function asDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 48 hours after uninstall Shopify asks us to forget the shop entirely.
 *
 * A shop that was reinstalled after the uninstall this request is about is
 * never wiped: that would delete a live store's history and session. We can
 * tell it apart because a reinstall clears uninstalledAt and sets installedAt
 * to after that uninstall (request time minus 48 hours). A shop still marked
 * installed with an older installedAt means we missed the uninstall webhook,
 * and it is wiped as asked.
 */
export async function handleShopRedact(shopDomain: string, delivery: ComplianceDelivery = {}, now = new Date()) {
  const shop = await prisma.shop.findUnique({ where: { domain: shopDomain } });
  const requestedAt = asDate(delivery.triggeredAt) ?? now;
  const uninstallAbout = new Date(requestedAt.getTime() - SHOP_REDACT_DELAY_MS - REDACT_SLACK_MS);
  if (shop && !shop.uninstalledAt && shop.installedAt > uninstallAbout) {
    console.warn(
      `[gdpr] shop/redact for ${shopDomain} (requested ${requestedAt.toISOString()}) ignored: reinstalled at ${shop.installedAt.toISOString()}`,
    );
    await prisma.gdprRequest.create({
      data: {
        shopDomain,
        topic: "shop/redact",
        payload: "{}",
        status: "skipped",
        result: JSON.stringify({ shopDeleted: false, reason: "reinstalled", requestedAt, installedAt: shop.installedAt }),
        completedAt: now,
      },
    });
    await logActivity(shop.id, "gdpr", "Shopify asked to erase this store's data after an earlier uninstall, but StorePilot was reinstalled since, so nothing was erased.");
    return { shopDeleted: false, disputes: 0, skipped: true as const };
  }
  let disputes = 0;
  if (shop) {
    disputes = await prisma.dispute.count({ where: { shopId: shop.id } });
    await prisma.shop.delete({ where: { id: shop.id } }); // cascades
    // Job rows name the shop without a relation (app-wide jobs have none), so no cascade.
    await prisma.job.deleteMany({ where: { shopId: shop.id } });
  }
  await prisma.session.deleteMany({ where: { shop: shopDomain } });
  await prisma.gdprRequest.deleteMany({ where: { shopDomain } });
  // Keep the completion count without recreating a link to the erased shop.
  // A repeated delivery for an absent shop needs no new receipt.
  if (shop) await prisma.gdprRequest.create({
    data: {
      shopDomain: "",
      topic: "shop/redact",
      payload: "{}",
      status: "completed",
      result: JSON.stringify({ shopDeleted: Boolean(shop), disputesDeleted: disputes }),
      completedAt: now,
    },
  });
  return { shopDeleted: Boolean(shop), disputes };
}

export async function handleCompliance(topic: string, shopDomain: string, payload: unknown, delivery: ComplianceDelivery = {}) {
  const p = (payload ?? {}) as CustomerPayload;
  switch (topic.toUpperCase().replace("/", "_")) {
    case "CUSTOMERS_DATA_REQUEST":
      return handleDataRequest(shopDomain, p, delivery);
    case "CUSTOMERS_REDACT":
      return handleCustomerRedact(shopDomain, p, delivery);
    case "SHOP_REDACT":
      return handleShopRedact(shopDomain, delivery);
    default:
      throw new Error(`Unhandled compliance topic ${topic}`);
  }
}

/** How long a customers/data_request export stays downloadable: the 30 days merchants have to answer it. */
export const PRIVACY_EXPORT_DAYS = 30;

/**
 * Clears data-request exports older than PRIVACY_EXPORT_DAYS. Each one is a
 * full copy of a customer's data, kept only so the merchant can pass it on.
 * The request row stays (ids only) so the merchant still sees it was handled.
 */
export async function purgeOldPrivacyExports(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PRIVACY_EXPORT_DAYS * 24 * 60 * 60 * 1000);
  const purged = await prisma.gdprRequest.updateMany({
    where: { topic: "customers/data_request", status: { not: "expired" }, createdAt: { lt: cutoff } },
    data: {
      status: "expired",
      result: JSON.stringify({ expired: true, note: `Export removed after ${PRIVACY_EXPORT_DAYS} days.` }),
    },
  });
  return purged.count;
}

export async function privacyRequests(shopDomain: string) {
  const rows = await prisma.gdprRequest.findMany({
    where: { shopDomain },
    orderBy: { createdAt: "desc" },
    take: 20,
    // Not payload or result: a data request's result is the customer's whole export.
    select: { id: true, topic: true, status: true, createdAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    topic: r.topic,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    hasExport: r.topic === "customers/data_request" && r.status === "completed",
  }));
}
