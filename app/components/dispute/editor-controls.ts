import { TEXT_FIELDS } from "../../lib/disputes/evidence-input";
import type { EvidenceTextField } from "../../lib/disputes/types";

export type Fields = Partial<Record<EvidenceTextField, string>>;

/** Missing and cleared fields both appear as empty inputs. */
function sameText(a: Fields, b: Fields): boolean {
  return TEXT_FIELDS.every((key) => (a[key] ?? "") === (b[key] ?? ""));
}

export function editorControls({ fields, saved, reviewed, editable, busy, checkRequired, notesDirty }: {
  fields: Fields;
  saved: Fields;
  reviewed: Fields | null;
  editable: boolean;
  busy: boolean;
  checkRequired: boolean;
  notesDirty: boolean;
}) {
  const dirty = !sameText(fields, saved);
  // A failed submission can create a new version. Keep the question open
  // only when the editor still shows exactly what the merchant reviewed.
  const confirming = editable && !checkRequired && !notesDirty && reviewed !== null && sameText(fields, reviewed);
  const available = editable && !busy && !checkRequired;
  const canReview = available && !notesDirty && Boolean(fields.uncategorizedText?.trim());
  return {
    dirty,
    confirming,
    canDraft: available && !notesDirty,
    canReview,
    canSubmit: canReview && confirming,
    canRestore: available && !dirty,
  };
}
