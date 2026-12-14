import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { errorKind, messageOf, PlanLimitError, UserFacingError } from "../../app/lib/errors";
import { AdminApiError } from "../../app/lib/shopify/admin-client";

// Same shape as @shopify/shopify-api's error classes: no `name`, only the class name.
class GraphqlQueryError extends Error {}

const prismaError = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });

describe("messageOf", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes user-facing messages through without logging", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(messageOf(new UserFacingError("That dispute is closed."))).toBe("That dispute is closed.");
    expect(messageOf(new PlanLimitError(3, 3))).toMatch(/used all 3 evidence packs/);
    expect(log).not.toHaveBeenCalled();
  });

  it("names Shopify only for Shopify errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const shopify = "Something went wrong talking to Shopify. Try again in a minute.";
    expect(messageOf(new AdminApiError("Shopify Admin API returned errors"))).toBe(shopify);
    expect(messageOf(new GraphqlQueryError("bad query"))).toBe(shopify);
  });

  it("says whether retrying helps for Shopify HTTP and permission failures", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(messageOf(new Response("{}", { status: 502 }))).toBe("Shopify is busy right now. Try again in a minute.");
    expect(messageOf(new Response("{}", { status: 429 }))).toBe("Shopify is busy right now. Try again in a minute.");
    expect(messageOf(new Response("{}", { status: 401 }))).toMatch(/sign in again\. Reload the page/);
    expect(messageOf(new Response("{}", { status: 403 }))).toMatch(/permission.*trying again won't help/);
    const denied = new AdminApiError("Shopify Admin API returned errors", [{ message: "no", extensions: { code: "ACCESS_DENIED" } }]);
    expect(messageOf(denied)).toMatch(/trying again won't help/);
  });

  it("logs a thrown Response's status, body and where it happened", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    messageOf(new Response('{"errors":"Throttled"}', { status: 429 }), { intent: "sync", shop: "a.myshopify.com" });
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    expect(log.mock.calls[0][0]).toBe('[action] intent=sync shop=a.myshopify.com Shopify answered HTTP 429: {"errors":"Throttled"}');
  });

  it("says data for database errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(messageOf(prismaError())).toBe("Something went wrong saving or loading your data. Try again in a minute.");
  });

  it("stays generic for anything else, and logs it", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new TypeError("x is undefined");
    expect(messageOf(error)).toBe("Something went wrong. Try again in a minute.");
    expect(messageOf("boom")).toBe("Something went wrong. Try again in a minute.");
    expect(log).toHaveBeenCalledWith("[action]", error);
  });
});

describe("errorKind", () => {
  it("classifies by source", () => {
    expect(errorKind(prismaError())).toBe("database");
    expect(errorKind(new AdminApiError("no data"))).toBe("shopify");
    expect(errorKind(new Error("plain"))).toBe("other");
    expect(errorKind(null)).toBe("other");
    expect(errorKind(undefined)).toBe("other");
  });
});
