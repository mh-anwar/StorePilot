// Loads the rows behind the prevention insights page: one shop's disputes
// from the last 12 months, with their evidence pack snapshots.

import type { Shop } from "@prisma/client";
import prisma from "../../db.server";
import { planFor } from "../billing/plans";
import type { StoreContext } from "../context.server";
import { buildInsights, previewInsights, windowStart, type InsightRow, type InsightSnapshot } from "./insights";
import { parseJson } from "./records.server";

/** Plenty for a year of disputes; keeps one odd store from loading everything. */
const MAX_ROWS = 5000;

export async function insightRows(shopId: string, now = new Date()): Promise<InsightRow[]> {
  const rows = await prisma.dispute.findMany({
    where: { shopId, initiatedAt: { gte: windowStart(now), lte: now } },
    select: {
      id: true,
      status: true,
      reason: true,
      amountCents: true,
      currencyCode: true,
      initiatedAt: true,
      orderName: true,
      customerId: true,
      evidenceSentOn: true,
      snapshot: true,
    },
    orderBy: { initiatedAt: "desc" },
    take: MAX_ROWS,
  });
  return rows.map(({ snapshot, ...r }) => {
    const s = parseJson<InsightSnapshot>(snapshot);
    return { ...r, snapshot: s && typeof s.createdAt === "string" ? s : null };
  });
}

/**
 * The page's data. Growth and Pro get every insight; Free gets the reason
 * mix (top 3, counts only) and nothing else leaves the server.
 */
export async function insightsFor(shop: Pick<Shop, "id" | "plan">, now = new Date()) {
  const plan = planFor(shop.plan);
  const full = buildInsights(await insightRows(shop.id, now), now);
  return plan.insights
    ? { locked: false as const, plan: plan.key, insights: full }
    : { locked: true as const, plan: plan.key, preview: previewInsights(full) };
}

/** Loader body shared by /app/insights and /demo/insights. */
export async function insightsLoader(ctx: StoreContext) {
  return { ...(await insightsFor(ctx.shop)), isDemo: ctx.isDemo };
}
export type InsightsData = Awaited<ReturnType<typeof insightsLoader>>;
