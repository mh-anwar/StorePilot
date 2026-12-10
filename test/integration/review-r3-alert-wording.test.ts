// Review R3: the arrival email is worded from what exists in the database.
// A store that has built nothing (every Free and Growth store, on arrival) must
// not be told "the evidence pack and a draft are waiting".
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runDeadlineAlerts } from "../../app/lib/alerts/deadlines.server";
import { setEmailTransport, type EmailMessage } from "../../app/lib/alerts/email.server";
import { buildPack, draftEvidence } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore, NOW } from "../helpers/store";

beforeAll(() => {
  process.env.SHOPIFY_API_KEY = "test-client-id";
});
afterAll(() => {
  delete process.env.SHOPIFY_API_KEY;
});

let outbox: EmailMessage[] = [];
beforeEach(async () => {
  await resetDb();
  outbox = [];
  setEmailTransport(async (m) => {
    outbox.push(m);
    return { sent: true };
  });
});
afterEach(() => setEmailTransport(null));

async function store(plan: string) {
  const ctx = await makeStore({ plan });
  ctx.shop = await prisma.shop.update({ where: { id: ctx.shop.id }, data: { email: "owner@example.com" } });
  await syncDisputes(ctx);
  return ctx;
}

const open = (shopId: string) =>
  prisma.dispute.findMany({
    where: { shopId, status: "NEEDS_RESPONSE", evidenceDueBy: { gt: NOW } },
    orderBy: { evidenceDueBy: "asc" },
  });

// The unconditional claim: every dispute in the email has a pack and a draft.
const WAITING = /The evidence pack and a draft are waiting in StorePilot\./;

describe("arrival email wording", () => {
  it("Free and Growth: nothing is built on arrival, so the email doesn't say it is", async () => {
    for (const plan of ["free", "growth"]) {
      await resetDb();
      outbox = [];
      const ctx = await store(plan);
      expect(await prisma.evidenceDraft.count({ where: { dispute: { shopId: ctx.shop.id } } })).toBe(0);
      expect(await runDeadlineAlerts(NOW)).toMatchObject({ emails: 1 });
      expect(outbox[0].text, plan).not.toMatch(WAITING);
      expect(outbox[0].text, plan).toContain("Open each one in StorePilot to gather the evidence and draft a response.");
      expect(outbox[0].html, plan).not.toMatch(WAITING);
    }
  });

  it("a pack without a draft is not 'a draft is waiting'", async () => {
    const ctx = await store("growth");
    for (const d of await open(ctx.shop.id)) await buildPack(ctx, d.id);
    await runDeadlineAlerts(NOW);
    expect(outbox[0].text).not.toMatch(WAITING);
  });

  it("says so once every dispute in the email has a pack and a draft", async () => {
    const ctx = await store("growth");
    for (const d of await open(ctx.shop.id)) {
      await buildPack(ctx, d.id);
      await draftEvidence(ctx, d.id);
    }
    await runDeadlineAlerts(NOW);
    expect(outbox[0].text).toContain("The evidence pack and a draft are waiting in StorePilot.");
  });

  it("names how many are ready when only some are", async () => {
    const ctx = await store("growth");
    const [first] = await open(ctx.shop.id);
    await buildPack(ctx, first.id);
    await draftEvidence(ctx, first.id);
    await runDeadlineAlerts(NOW);
    expect(outbox[0].text).not.toMatch(WAITING);
    expect(outbox[0].text).toContain("waiting in StorePilot for 1 of them (marked above)");
    expect(outbox[0].text.match(/Draft ready\./g)).toHaveLength(1);
    expect(outbox[0].text).toMatch(new RegExp(`- ${first.orderName}: .*Draft ready\\.`));
  });
});
