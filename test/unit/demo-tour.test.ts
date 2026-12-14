// The demo's guided tour (lib/demo/tour.ts) and its links from guides
// (lib/demo/links.ts): pure logic, no database.
import { describe, expect, it } from "vitest";
import { demoDisputes } from "../../app/lib/demo/fixtures";
import { DEMO_REASONS, demoLinkFor, INQUIRY, resolveDemoReason } from "../../app/lib/demo/links";
import { LETTER_REASONS } from "../../app/lib/letter-tool";
import { disputeIdFromPath, tourCookieHeader, tourFor, tourHidden, type TourFacts } from "../../app/lib/demo/tour";

const fresh: TourFacts = {
  urgentDisputeId: "d1",
  urgentLabel: "#1044",
  worked: false,
  edited: false,
  submitted: false,
  outcome: null,
};
const states = (facts: TourFacts, path = "/demo") => tourFor(facts, path).steps.map((s) => s.state);

describe("tourFor", () => {
  it("starts at step 1 with a link to the most urgent dispute", () => {
    const tour = tourFor(fresh, "/demo");
    expect(states(fresh)).toEqual(["current", "todo", "todo", "todo"]);
    expect(tour.current).toBe(0);
    expect(tour.steps[0].href).toBe("/demo/disputes/d1");
    expect(tour.steps[0].title).toContain("#1044");
    expect(tour.done).toBe(false);
    expect(tour.showDecide).toBe(false);
  });

  it("ticks step 1 while a dispute is open", () => {
    expect(states(fresh, "/demo/disputes/d1")).toEqual(["done", "current", "todo", "todo"]);
    expect(states(fresh, "/demo/disputes/other/")).toEqual(["done", "current", "todo", "todo"]);
    expect(states(fresh, "/demo/settings")).toEqual(["current", "todo", "todo", "todo"]);
  });

  it("stays past step 1 after leaving the dispute, and links later steps back to it", () => {
    const after = { ...fresh, opened: true, lastDisputeId: "d7" };
    expect(states(after, "/demo/settings")).toEqual(["done", "current", "todo", "todo"]);
    expect(tourFor(after, "/demo/settings").steps[1].href).toBe("/demo/disputes/d7");
    expect(tourFor({ ...after, worked: true }, "/demo/billing").steps[2].href).toBe("/demo/disputes/d7");
    // Already on it: no link to the page you're on.
    expect(tourFor(after, "/demo/disputes/d7").steps[1].href).toBeUndefined();
  });

  it("choosing Fight or Accept counts as reading the case", () => {
    expect(states({ ...fresh, worked: true })).toEqual(["done", "done", "current", "todo"]);
  });

  it("an edited draft ticks the steps before it", () => {
    expect(states({ ...fresh, worked: true, edited: true })).toEqual(["done", "done", "done", "current"]);
  });

  it("after submitting, the last step asks for the bank's decision", () => {
    const tour = tourFor({ ...fresh, submitted: true }, "/demo");
    expect(tour.steps.map((s) => s.state)).toEqual(["done", "done", "done", "current"]);
    expect(tour.showDecide).toBe(true);
    expect(tour.steps[3].title).toMatch(/bank decides/);
  });

  it("is done once a submitted response is decided", () => {
    const won = tourFor({ ...fresh, submitted: true, outcome: "WON" }, "/demo");
    expect(won.done).toBe(true);
    expect(won.current).toBeNull();
    expect(won.showDecide).toBe(false);
    expect(won.outcome).toBe("WON");
    expect(tourFor({ ...fresh, outcome: "LOST" }, "/demo").done).toBe(true);
  });

  it("has no link when nothing is left to answer", () => {
    expect(tourFor({ ...fresh, urgentDisputeId: null, urgentLabel: null }, "/demo").steps[0].href).toBeUndefined();
  });
});

describe("tour helpers", () => {
  it("reads the dispute id from the path", () => {
    expect(disputeIdFromPath("/demo/disputes/abc")).toBe("abc");
    expect(disputeIdFromPath("/demo/disputes")).toBeNull();
    expect(disputeIdFromPath("/app/disputes/abc")).toBeNull();
  });

  it("closing sets a cookie that reopening clears", () => {
    expect(tourHidden(null)).toBe(false);
    expect(tourHidden("sp_demo=x; sp_tour=off")).toBe(true);
    expect(tourHidden("sp_tour=")).toBe(false);
    expect(tourCookieHeader(true, true)).toMatch(/^sp_tour=off; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
    expect(tourCookieHeader(false, false)).toBe("sp_tour=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  });
});

describe("demo links", () => {
  it("lists exactly the reasons with an open demo dispute", () => {
    const open = demoDisputes().filter((d) => d.status === "NEEDS_RESPONSE");
    const expected = new Set(open.map((d) => d.reasonDetails.reason));
    if (open.some((d) => d.type === "INQUIRY")) expected.add(INQUIRY);
    expect([...DEMO_REASONS].sort()).toEqual([...expected].sort());
  });

  it("resolves reasons and guide slugs", () => {
    expect(resolveDemoReason("FRAUDULENT")).toBe("FRAUDULENT");
    expect(resolveDemoReason("fraudulent")).toBe("FRAUDULENT");
    expect(resolveDemoReason("duplicate-charge")).toBe("DUPLICATE");
    expect(resolveDemoReason("product_not_received")).toBe("PRODUCT_NOT_RECEIVED");
    expect(resolveDemoReason("unrecognized-charge")).toBe("UNRECOGNIZED");
    expect(resolveDemoReason("inquiry")).toBe(INQUIRY);
    expect(resolveDemoReason("deadlines")).toBeNull();
    expect(resolveDemoReason("constructor")).toBeNull();
    expect(resolveDemoReason("<script>")).toBeNull();
    expect(resolveDemoReason("")).toBeNull();
    expect(resolveDemoReason(null)).toBeNull();
  });

  it("links to the matching demo dispute, or to the inbox", () => {
    expect(demoLinkFor("FRAUDULENT")).toBe("/demo?from=guide&reason=fraudulent");
    expect(demoLinkFor("DUPLICATE", "tool")).toBe("/demo?from=tool&reason=duplicate-charge");
    expect(demoLinkFor("inquiry")).toBe("/demo?from=guide&reason=inquiry");
    // A real reason the demo has no dispute for, and a guide with no reason.
    expect(demoLinkFor("insufficient-funds")).toBe("/demo?from=guide");
    expect(demoLinkFor("deadlines")).toBe("/demo?from=guide");
  });
});

describe("demo CTAs on guides, reason codes and tools", () => {
  const call = async (path: "guides" | "reason-codes", slug: string) => {
    const { loader } =
      path === "guides" ? await import("../../app/routes/guides.$slug") : await import("../../app/routes/reason-codes.$slug");
    const args = { request: new Request(`https://storepilot.example/${path}/${slug}`), params: { slug }, context: {} };
    return loader(args as never);
  };

  it("a guide's Try the demo opens the demo dispute with its reason", async () => {
    expect((await call("guides", "fraudulent")).demoHref).toBe("/demo?from=guide&reason=fraudulent");
    expect((await call("guides", "inquiry")).demoHref).toBe("/demo?from=guide&reason=inquiry");
    // A guide that isn't about one reason goes to the demo inbox.
    expect((await call("guides", "shopify-chargeback-what-to-do")).demoHref).toBe("/demo?from=guide");
  });

  it("a reason code page links the demo dispute for its guide's reason", async () => {
    expect((await call("reason-codes", "visa-10-4")).demoHref).toBe("/demo?from=guide&reason=fraudulent");
  });

  it("every reason the tools offer gives a working demo link", () => {
    for (const { reason } of LETTER_REASONS) {
      const href = demoLinkFor(reason, "tool");
      const params = new URL(href, "https://x").searchParams;
      expect(params.get("from")).toBe("tool");
      const linked = params.get("reason");
      // Linked only when the demo has that dispute, and the link resolves back to the reason.
      if (linked) expect(resolveDemoReason(linked)).toBe(reason);
      expect(Boolean(linked)).toBe(DEMO_REASONS.has(reason));
    }
    expect(demoLinkFor("inquiry", "tool")).toBe("/demo?from=tool&reason=inquiry");
  });
});
