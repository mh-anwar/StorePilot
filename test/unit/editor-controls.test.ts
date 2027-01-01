import { expect, it } from "vitest";
import { editorControls } from "../../app/components/dispute/editor-controls";
import { TEXT_FIELDS } from "../../app/lib/disputes/evidence-input";

const saved = { uncategorizedText: "The parcel was delivered." };
const editor = { fields: saved, saved, reviewed: saved, editable: true, busy: false, checkRequired: false, notesDirty: false };

it("allows review of a letter but requires confirmation before submission", () => {
  expect(editorControls({ ...editor, reviewed: null })).toMatchObject({
    canReview: true, confirming: false, canSubmit: false, canRestore: true,
  });
});

it.each(TEXT_FIELDS)("editing %s blocks both Restore and a stale submission", (key) => {
  const fields = { ...saved, [key]: "Changed" };
  expect(editorControls({ ...editor, fields })).toMatchObject({
    dirty: true, confirming: false, canSubmit: false, canRestore: false,
  });
  // Merchants can still submit new edits directly after reviewing them.
  expect(editorControls({ ...editor, fields, reviewed: fields })).toMatchObject({
    canSubmit: true, canRestore: false,
  });
  expect(editorControls({ ...editor, fields, saved: fields }).canRestore).toBe(true);
});

it("keeps confirmation on an unchanged reload, including cleared inputs", () => {
  const reviewed = { ...saved, customerFirstName: "" };
  expect(editorControls({ ...editor, reviewed })).toMatchObject({
    dirty: false, confirming: true, canSubmit: true, canRestore: true,
  });
});

it("never submits a blank letter", () => {
  const blank = { uncategorizedText: "  \n " };
  expect(editorControls({ ...editor, fields: blank, reviewed: blank })).toMatchObject({
    canReview: false, canSubmit: false,
  });
});

it("prevents re-submitting and restoring while a request is running or the dispute is locked", () => {
  for (const state of [{ busy: true }, { editable: false }]) {
    expect(editorControls({ ...editor, ...state })).toMatchObject({
      canReview: false, canSubmit: false, canRestore: false,
    });
  }
});

it("offers a status check instead of a second submission when the first result is unclear", () => {
  expect(editorControls({ ...editor, checkRequired: true })).toMatchObject({
    confirming: false, canReview: false, canSubmit: false, canRestore: false,
  });
});

it("requires unsaved notes to be resolved before drafting or submitting a response", () => {
  expect(editorControls({ ...editor, notesDirty: true })).toMatchObject({
    canDraft: false, confirming: false, canReview: false, canSubmit: false,
  });
  expect(editorControls(editor)).toMatchObject({ canDraft: true, canSubmit: true });
});
