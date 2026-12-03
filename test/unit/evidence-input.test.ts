import { expect, it } from "vitest";
import { evidenceUpdateInput, fieldsFromForm, mailingAddress, TEXT_FIELDS } from "../../app/lib/disputes/evidence-input";
import { FIELD_LIMIT, LETTER_LIMIT } from "../../app/lib/disputes/draft/template";

it("sends every text field, clearing blanks, within the editor's limits", () => {
  const input = evidenceUpdateInput({ uncategorizedText: "x ".repeat(5000), accessActivityLog: "y".repeat(FIELD_LIMIT + 10), customerFirstName: "  Ada " }, false);
  for (const key of TEXT_FIELDS) expect(typeof input[key]).toBe("string");
  expect((input.uncategorizedText as string).length).toBeLessThanOrEqual(LETTER_LIMIT);
  expect((input.accessActivityLog as string).length).toBeLessThanOrEqual(FIELD_LIMIT);
  expect(input.customerFirstName).toBe("Ada");
  expect(input.refundPolicyDisclosure).toBe("");
  expect(input).not.toHaveProperty("submitEvidence");
  expect(evidenceUpdateInput({}, true).submitEvidence).toBe(true);
});
it("drops an address with nothing Shopify can use", () => {
  expect(evidenceUpdateInput({ shippingAddress: { name: "Ada", address1: null, city: "" } }, false)).not.toHaveProperty("shippingAddress");
  expect(mailingAddress({ address1: "10 King", provinceCode: "ON", province: "Ontario", countryCode: "CA", country: "Canada" })).toEqual({ address1: "10 King", provinceCode: "ON", countryCode: "CA" });
});
it("reads the form: trims, removes cleared fields, keeps untouched ones", () => {
  const form = new FormData();
  form.set("uncategorizedText", "  New letter ");
  form.set("refundPolicyDisclosure", "   ");
  const next = fieldsFromForm(form, { refundPolicyDisclosure: "Old", accessActivityLog: "Kept" });
  expect(next).toEqual({ uncategorizedText: "New letter", accessActivityLog: "Kept" });
});
it("counts CRLF newlines as one character, like the textarea's maxLength", () => {
  const line = "a".repeat(99);
  const letter = Array.from({ length: 45 }, () => line).join("\r\n"); // 4499 chars with LF, 4543 with CRLF
  const form = new FormData();
  form.set("uncategorizedText", letter);
  const text = fieldsFromForm(form, {}).uncategorizedText!;
  expect(text).toBe(letter.replace(/\r\n/g, "\n"));
  expect(text.endsWith("…")).toBe(false);
});
it("clips an over-long posted field instead of sending it", () => {
  const form = new FormData();
  form.set("accessActivityLog", "word ".repeat(1000));
  expect(fieldsFromForm(form, {}).accessActivityLog!.length).toBeLessThanOrEqual(FIELD_LIMIT);
});
