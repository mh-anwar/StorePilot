// Links into the demo from guides and tools: `/demo?from=guide&reason=fraudulent`
// opens the visitor's demo dispute with that reason (demo._index.tsx). Safe to
// import from client code.

import { guideBySlug, guideForReason } from "../guides";

/** Where a demo link came from, kept as one fixed word in the funnel counts. */
export type DemoLinkSource = "guide" | "tool" | "landing";
export const DEMO_LINK_SOURCES: readonly DemoLinkSource[] = ["guide", "tool", "landing"];

/** Query parameter on the first visit's cookie redirect (demo.server.ts demoContext). */
export const HANDSHAKE_PARAM = "sp_c";

/** Pseudo-reason for inquiries (the guide `/guides/inquiry` has no reason code). */
export const INQUIRY = "INQUIRY";

/**
 * Reasons with an open dispute in the demo fixtures (fixtures.ts DISPUTES),
 * plus INQUIRY for the inquiry. A test keeps this in step with the fixtures;
 * it is copied here so client code doesn't pull in the fixtures.
 */
export const DEMO_REASONS: ReadonlySet<string> = new Set([
  "PRODUCT_NOT_RECEIVED",
  "FRAUDULENT",
  "PRODUCT_UNACCEPTABLE",
  "CREDIT_NOT_PROCESSED",
  "SUBSCRIPTION_CANCELLED",
  "UNRECOGNIZED",
  "DUPLICATE",
  INQUIRY,
]);

/**
 * A Shopify dispute reason ("FRAUDULENT", any case) or a guide slug
 * ("duplicate-charge", "inquiry") as a reason code, or INQUIRY. Null for
 * anything else, including guides that aren't about one reason.
 */
export function resolveDemoReason(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v || v.length > 64) return null;
  if (v.toLowerCase() === "inquiry") return INQUIRY;
  const guide = guideBySlug(v.toLowerCase());
  if (guide) return guide.reasons[0] ?? null;
  const upper = v.toUpperCase().replace(/-/g, "_");
  return /^[A-Z_]+$/.test(upper) && guideForReason(upper) ? upper : null;
}

/**
 * The demo link for a reason or guide slug: straight to the demo dispute with
 * that reason when the demo has one, otherwise the demo inbox.
 */
export function demoLinkFor(reasonOrSlug: string | null | undefined, from: DemoLinkSource = "guide"): string {
  const reason = resolveDemoReason(reasonOrSlug);
  const params = new URLSearchParams({ from });
  if (reason && DEMO_REASONS.has(reason)) {
    params.set("reason", reason === INQUIRY ? "inquiry" : (guideForReason(reason)?.slug ?? reason.toLowerCase()));
  }
  return `/demo?${params}`;
}
