import { expect, it } from "vitest";
import { UserFacingError } from "../../app/lib/errors";
import type { AdminClient } from "../../app/lib/shopify/admin-client";
import { updateDisputeEvidence } from "../../app/lib/shopify/api.server";

const id = "gid://shopify/ShopifyPaymentsDisputeEvidence/123";

function reply(payload: unknown): AdminClient {
  return { graphql: async <T>() => ({ disputeEvidenceUpdate: payload }) as T };
}

it.each([
  ["save", false, false],
  ["submit", true, true],
  ["save without confirming submission", true, false],
] as const)("recognizes a matching response for %s", async (_, submitEvidence, submitted) => {
  const admin = reply({ disputeEvidence: { id, submitted }, userErrors: [] });
  await expect(updateDisputeEvidence(admin, id, { submitEvidence })).resolves.toEqual({ submitted, errors: [] });
});

it("preserves Shopify's rejection details when it returns no evidence", async () => {
  const admin = reply({
    disputeEvidence: null,
    userErrors: [
      { field: ["input", "uncategorizedText"], message: "Too long" },
      { field: null, message: "Dispute is closed" },
    ],
  });
  await expect(updateDisputeEvidence(admin, id, {})).resolves.toEqual({
    submitted: false,
    errors: ["input.uncategorizedText: Too long", "Dispute is closed"],
  });
});

it.each([
  ["missing payload", null],
  ["missing evidence", { userErrors: [] }],
  ["null evidence", { disputeEvidence: null, userErrors: [] }],
  ["wrong ID", { disputeEvidence: { id: "another-form", submitted: false }, userErrors: [] }],
  ["missing flag", { disputeEvidence: { id }, userErrors: [] }],
  ["missing errors list", { disputeEvidence: { id, submitted: false } }],
  ["unexpected submission on save", { disputeEvidence: { id, submitted: true }, userErrors: [] }],
])("asks the merchant to check Shopify on a save with %s", async (_, payload) => {
  const result = updateDisputeEvidence(reply(payload), id, {});
  await expect(result).rejects.toBeInstanceOf(UserFacingError);
  await expect(result).rejects.toThrow(/Check the dispute in your Shopify admin/);
});

it.each([
  { id, submitted: "false" },
  { id: "another-form", submitted: true },
])("doesn't confirm a submission from invalid evidence %j", async (disputeEvidence) => {
  const admin = reply({ disputeEvidence, userErrors: [] });
  await expect(updateDisputeEvidence(admin, id, { submitEvidence: true })).rejects.toBeInstanceOf(UserFacingError);
});
