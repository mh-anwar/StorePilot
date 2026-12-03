import { expect, it } from "vitest";
import { MockShopifyAdmin } from "../../app/lib/demo/mock-admin";

it("keeps the call log bounded on a long-lived demo instance", async () => {
  const admin = new MockShopifyAdmin();
  for (let i = 0; i < 2500; i++) await admin.graphql("query StorePilotShop { shop { name } }");
  expect(admin.calls.length).toBeLessThanOrEqual(1000);
  expect(admin.calls.length).toBeGreaterThan(0);
  expect(admin.calls.at(-1)!.operation).toBe("StorePilotShop");
});
