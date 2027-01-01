import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DisputeView } from "../../app/components/DisputeView";
import { detailAction, detailLoader } from "../../app/lib/handlers.server";
import { draftEvidence } from "../../app/lib/disputes/pack.server";
import { syncDisputes } from "../../app/lib/disputes/sync.server";
import { prisma, resetDb } from "../helpers/db";
import { makeStore } from "../helpers/store";

// Supply the action result through the router hook, and render with real
// loader data. No browser, Shopify account or network requests are needed.
const fetcher = vi.hoisted(() => ({ state: "idle", data: undefined as unknown }));
vi.mock("react-router", async (original) => ({
  ...(await original<typeof import("react-router")>()),
  useFetcher: () => fetcher,
  useBlocker: () => ({ state: "unblocked" }),
}));

it("renders review, uncertain reply, and recovered response in the shared editor", async () => {
  await resetDb();
  const ctx = await makeStore({ plan: "pro" });
  await syncDisputes(ctx);
  const d = await prisma.dispute.findFirstOrThrow({ where: { shopId: ctx.shop.id, orderName: "#1044" } });
  await draftEvidence(ctx, d.id);
  const render = async () =>
    renderToStaticMarkup(createElement(DisputeView, { base: "/app", data: await detailLoader(ctx, d.id) }));
  expect(await render()).toContain("Submit to the bank");
  const offline = { ...ctx, admin: { graphql: async () => { throw new Error("disconnected"); } } };
  const post = (intent: string) => new Request("https://example.test/", {
    method: "POST",
    body: new URLSearchParams({ intent, uncategorizedText: "Updated draft" }),
  });
  fetcher.data = await detailAction(offline, d.id, post("submit"));
  const pending = await render();
  expect(pending).toContain("Check submission status");
  expect(pending).not.toContain("Submit to the bank");
  expect(pending).not.toContain("Save to Shopify");
  ctx.admin.getDispute(d.shopifyId)!.evidenceSentOn = new Date().toISOString();
  fetcher.data = await detailAction(ctx, d.id, post("check_submission"));
  const resolved = await render();
  expect(resolved).toContain("Response submitted to the bank");
  expect(resolved).toContain("This is your latest local draft");
  expect(resolved).not.toContain("Check submission status");
  expect(resolved).not.toContain("StorePilot sent response v");
});
