import { updateDisputeEvidence } from "../../app/lib/shopify/api.server";
import { describe, expect, it } from "vitest";
import { AdminApiError, fromShopifyAdmin, isThrottled, type GraphqlAdminLike } from "../../app/lib/shopify/admin-client";

const json = (body: unknown) => new Response(JSON.stringify(body));
// The shape @shopify/shopify-api throws for a THROTTLED GraphQL response.
const throttled = Object.assign(new Error("Throttled"), {
  name: "GraphqlQueryError",
  body: { errors: { graphQLErrors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] } },
});

function fake(responses: Array<Response | Error>) {
  let calls = 0;
  const admin: GraphqlAdminLike = {
    async graphql() {
      const next = responses[Math.min(calls++, responses.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { admin, calls: () => calls };
}

describe("fromShopifyAdmin", () => {
  it("retries a throttled query and returns the data", async () => {
    const waits: number[] = [];
    const f = fake([throttled, throttled, json({ data: { ok: 1 } })]);
    const client = fromShopifyAdmin(f.admin, { sleep: async (ms) => void waits.push(ms) });
    await expect(client.graphql("query { ok }")).resolves.toEqual({ ok: 1 });
    expect(f.calls()).toBe(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it("never replays an irreversible evidence submission on throttling", async () => {
    const f = fake([throttled]);
    const client = fromShopifyAdmin(f.admin, { sleep: async () => {} });
    await expect(updateDisputeEvidence(client, "form", { submitEvidence: true })).rejects.toThrow("Throttled");
    expect(f.calls()).toBe(1);
  });

  it("gives up after the last retry", async () => {
    const f = fake([throttled]);
    const client = fromShopifyAdmin(f.admin, { sleep: async () => {} });
    await expect(client.graphql("query { ok }")).rejects.toThrow("Throttled");
    expect(f.calls()).toBe(3);
  });

  it("doesn't retry other errors", async () => {
    const f = fake([json({ errors: [{ message: "Field 'x' doesn't exist" }] })]);
    const client = fromShopifyAdmin(f.admin, { sleep: async () => {} });
    await expect(client.graphql("query { x }")).rejects.toBeInstanceOf(AdminApiError);
    expect(f.calls()).toBe(1);
  });

  it("recognises throttling in its different shapes", () => {
    expect(isThrottled(throttled)).toBe(true);
    expect(isThrottled(Object.assign(new Error("429"), { name: "HttpThrottlingError" }))).toBe(true);
    expect(isThrottled(new AdminApiError("x", [{ extensions: { code: "THROTTLED" } }]))).toBe(true);
    // The app library rethrows a failed HTTP call as a Response.
    expect(isThrottled(new Response("{}", { status: 429 }))).toBe(true);
    expect(isThrottled(new Response("{}", { status: 403 }))).toBe(false);
    expect(isThrottled(new Error("boom"))).toBe(false);
    expect(isThrottled(null)).toBe(false);
  });
});
