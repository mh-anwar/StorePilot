// R1 review: a disputes webhook must not be dropped just because the Shopify
// library has no Admin API client for the shop right now.
//
// authenticate.webhook returns `admin: undefined` (and no session) whenever
// the shop's offline session can't be used. With expiring offline tokens that
// is not only "uninstalled": the refresh token runs out after 90 days in which
// nobody opened the app and no webhook arrived, and the library then carries
// on without a session (InvalidRefreshTokenResponse is caught inside it).
// Those quiet stores are exactly the ones counting on the "a dispute arrived"
// email, and storing the dispute from the payload needs no Admin API at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { incomingDemoDispute } from "../../app/lib/demo/fixtures";
import { webhookPayloadFor } from "../../app/lib/demo/mock-admin";
import { setAdminProvider } from "../../app/lib/jobs/admin.server";
import { runJobsOnce } from "../../app/lib/jobs/worker.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

// The route only uses authenticate.webhook; each test says what it returns.
const webhook = vi.fn();
vi.mock("../../app/shopify.server", () => ({
  shopifyConfigured: false,
  authenticate: { webhook: (r: Request) => webhook(r) },
}));
const { action } = await import("../../app/routes/webhooks.disputes");

const args = (request: Request) => ({ request, params: {}, context: {} }) as never;
const post = () => new Request("http://app.test/webhooks/disputes", { method: "POST" });

beforeEach(async () => {
  await resetDb();
  webhook.mockReset();
});
afterEach(() => setAdminProvider(null));

/** What the library returns when the offline session is missing or its refresh token has run out. */
function deliveryWithoutAdmin(shop: string, n: number, webhookId: string) {
  const { dispute } = incomingDemoDispute(NOW, n);
  webhook.mockResolvedValue({
    shop,
    topic: "DISPUTES_CREATE",
    webhookId,
    payload: webhookPayloadFor(dispute),
    session: undefined,
    admin: undefined,
  });
  return dispute;
}

describe("disputes webhook without an Admin API client", () => {
  it("still stores the dispute of an installed shop and queues its job", async () => {
    const ctx = await makeStore();
    const dispute = deliveryWithoutAdmin(ctx.shop.domain, 41, "wh-no-admin");

    const res = await action(args(post()));
    expect(res.status).toBe(200);

    // The row is what the deadline emails and the inbox read: without it the
    // merchant never hears about the dispute.
    const row = await prisma.dispute.findUnique({
      where: { shopId_shopifyId: { shopId: ctx.shop.id, shopifyId: dispute.id } },
    });
    expect(row).not.toBeNull();
    expect(row).toMatchObject({ status: "NEEDS_RESPONSE", amountCents: 18900 });
    expect(row!.evidenceDueBy).not.toBeNull();
    expect(await prisma.activity.count({ where: { shopId: ctx.shop.id, kind: "dispute_opened" } })).toBe(1);
    expect(await prisma.job.count({ where: { shopId: ctx.shop.id, kind: "dispute.process" } })).toBe(1);

    // The job can't reach Shopify either; it gives up quietly and the row stays.
    setAdminProvider(async () => null);
    expect(await runJobsOnce()).toMatchObject({ ran: 1, done: 1 });
    expect(await prisma.dispute.count({ where: { shopId: ctx.shop.id } })).toBe(1);
  });

  it("is still ignored for a shop that was uninstalled", async () => {
    const ctx = await makeStore();
    await prisma.shop.update({ where: { id: ctx.shop.id }, data: { uninstalledAt: new Date() } });
    deliveryWithoutAdmin(ctx.shop.domain, 42, "wh-uninstalled");
    expect((await action(args(post()))).status).toBe(200);
    expect(await prisma.dispute.count()).toBe(0);
    expect(await prisma.job.count()).toBe(0);
  });

  it("is still ignored for a shop we don't know", async () => {
    deliveryWithoutAdmin("never-installed.myshopify.com", 43, "wh-unknown");
    expect((await action(args(post()))).status).toBe(200);
    expect(await prisma.dispute.count()).toBe(0);
    expect(await prisma.shop.count()).toBe(0);
  });
});
