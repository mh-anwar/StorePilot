// Shop lifecycle: install, refresh of store details/policies, uninstall.

import type { Shop } from "@prisma/client";
import prisma from "../db.server";
import { setPlan } from "./billing/billing.server";
import { isReservedDemoDomain } from "./demo/visitor";
import { logActivity, type StoreContext } from "./context.server";
import { syncDisputes } from "./disputes/sync.server";
import type { AdminClient } from "./shopify/admin-client";
import { fetchShop } from "./shopify/api.server";
import { policiesFromShop } from "./shopify/normalize";
import { cleanZone } from "./shop-time";

export async function ensureShop(domain: string, opts: { isDemo?: boolean } = {}): Promise<Shop> {
  // The public demo owns these domains; a real store must never share their rows.
  if (isReservedDemoDomain(domain) && !opts.isDemo) throw new Error("Reserved demo shop domain");
  // Every embedded request lands here. Read first: an upsert is a write and
  // would take SQLite's single write lock on a plain page view.
  const existing = await prisma.shop.findUnique({ where: { domain } });
  if (existing) return existing;
  return prisma.shop.upsert({
    where: { domain },
    create: { domain, isDemo: opts.isDemo ?? false },
    update: {},
  });
}

/** Pulls name, email, currency and policies. Policies the merchant typed into
 * settings win over the store's published ones. */
export async function refreshShopDetails(shop: Shop, admin: AdminClient): Promise<Shop> {
  const remote = await fetchShop(admin);
  const policies = policiesFromShop(remote);
  return prisma.shop.update({
    where: { id: shop.id },
    data: {
      name: remote.name,
      email: remote.email ?? null,
      currencyCode: remote.currencyCode,
      refundPolicy: shop.refundPolicy ?? policies.refund,
      shippingPolicy: shop.shippingPolicy ?? policies.shipping,
      supportEmail: shop.supportEmail ?? remote.email ?? null,
      // Only a zone Intl understands; otherwise keep what we had (null = UTC).
      timezone: cleanZone(remote.ianaTimezone) ?? shop.timezone ?? null,
    },
  });
}

/** Fills Shop.timezone for a shop installed before we read it. Returns the zone saved, or null. */
export async function fillShopZone(shop: Shop, admin: AdminClient): Promise<string | null> {
  if (shop.timezone) return shop.timezone;
  const zone = cleanZone((await fetchShop(admin)).ianaTimezone);
  if (zone) await prisma.shop.update({ where: { id: shop.id }, data: { timezone: zone } });
  return zone;
}

/**
 * Runs after every successful OAuth / token exchange (shopify.server afterAuth).
 * Cheap when nothing changed, so it is fine that it runs on re-auth too.
 */
export async function onInstalled(domain: string, client: AdminClient) {
  const existing = await prisma.shop.findUnique({ where: { domain } });
  const reinstall = Boolean(existing?.uninstalledAt);
  let shop = await ensureShop(domain);
  if (reinstall || !existing) {
    shop = await prisma.shop.update({
      where: { id: shop.id },
      data: { uninstalledAt: null, installedAt: new Date() },
    });
  }
  const ctx: StoreContext = { shop, admin: client, actor: "system", isDemo: false };
  try {
    ctx.shop = await refreshShopDetails(shop, client);
  } catch (error) {
    console.error(`[install] could not read shop details for ${domain}`, error);
  }
  if (!existing || reinstall) {
    await logActivity(shop.id, "installed", reinstall ? "StorePilot was reinstalled." : "StorePilot was installed.");
    try {
      await syncDisputes(ctx);
    } catch (error) {
      console.error(`[install] initial dispute sync failed for ${domain}`, error);
    }
  }
  return ctx.shop;
}

/**
 * app/uninstalled. `triggeredAt` is when Shopify raised the event
 * (X-Shopify-Triggered-At). Deliveries can be late: an uninstall raised
 * before the shop's latest install belongs to an earlier install, and acting
 * on it would delete the fresh session of a merchant who just reinstalled.
 */
export async function markUninstalled(domain: string, triggeredAt?: string | Date | null): Promise<{ ignored: boolean }> {
  const raisedAt = triggeredAt ? new Date(triggeredAt) : null;
  if (raisedAt && !Number.isNaN(raisedAt.getTime())) {
    const current = await prisma.shop.findUnique({ where: { domain }, select: { installedAt: true } });
    if (current && current.installedAt > raisedAt) {
      console.warn(
        `[uninstall] ignored a late app/uninstalled for ${domain}: raised ${raisedAt.toISOString()}, reinstalled ${current.installedAt.toISOString()}`,
      );
      return { ignored: true };
    }
  }
  await prisma.session.deleteMany({ where: { shop: domain } });
  await prisma.shop.updateMany({
    where: { domain, uninstalledAt: null },
    data: { uninstalledAt: new Date() },
  });
  // Shopify cancels every app subscription on uninstall. Without this a
  // reinstalled shop keeps its old paid plan (auto-drafts, alerts) until
  // someone opens the app and billing.check corrects it.
  const shop = await prisma.shop.findUnique({ where: { domain } });
  if (shop && shop.plan !== "free") await setPlan(shop, "free");
  return { ignored: false };
}
