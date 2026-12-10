# Attaching the evidence packet PDF to a Shopify Payments dispute

Researched 2026-12-10 against the Admin GraphQL schemas for 2026-10 (the app's
`api_version`), 2027-01 (release candidate, stable on 2027-01-01) and `unstable`.

## Short answer

- **On 2026-10 an app can't attach a new file.** `stagedUploadsCreate` accepts
  `resource: DISPUTE_FILE_UPLOAD`, but nothing takes the staged file afterwards.
  The file fields on `ShopifyPaymentsDisputeEvidenceUpdateInput`
  (`uncategorizedFile`, `shippingDocumentationFile`, `customerCommunicationFile`,
  `refundPolicyFile`, `cancellationPolicyFile`, `serviceDocumentationFile`) are all
  `ShopifyPaymentsDisputeFileUploadUpdateInput { id: ID!, destroy: Boolean }`: they
  point at a file upload that already exists, they don't create one. Shopify staff
  confirmed the gap in the community threads below and suggested the legacy REST
  `DisputeFileUpload` endpoint as a workaround. New public apps must use GraphQL,
  so REST is not an option for us.
- **2027-01 adds the missing step.** `ShopifyPaymentsDisputeEvidenceUpdateInput`
  gets `uploadedFiles: [ShopifyPaymentsUploadedDisputeFile!]` (`originalSource` =
  the staged upload's `resourceUrl`, `originalFileName`, `disputeEvidenceFileType`)
  and `deletedFileIds: [ID!]`.
- **It needs a new scope:** `write_shopify_payments_dispute_file_uploads`, on top of
  `write_shopify_payments_dispute_evidences`. The staff member also needs the
  `manage_disputes` permission. We have NOT added the scope (shopify.app.toml is
  unchanged). Adding it makes every installed store re-approve the app.

## The flow on 2027-01

1. `stagedUploadsCreate(input: [{ resource: DISPUTE_FILE_UPLOAD, filename, mimeType: "application/pdf", httpMethod: POST }])`
   returns `url`, `parameters`, `resourceUrl`.
2. POST the bytes to `url` as multipart form data: every `parameters` name/value,
   then the file as `file`.
3. `disputeEvidenceUpdate(id: <evidence id>, input: { uploadedFiles: [{ originalSource: resourceUrl, originalFileName, disputeEvidenceFileType: UNCATEGORIZED_FILE }] })`.
   Leave out `submitEvidence` so this saves and never submits.

## Limits

- File types: PDF, JPEG, PNG. PDF portfolios are refused (`PORTFOLIO_TYPE`, 2027-01).
- Size: all files on one dispute together under 4 MB (REST DisputeFileUpload docs;
  GraphQL errors `TOO_LARGE`, `FILES_SIZE_EXCEEDED_LIMIT`). Our packet is capped at
  2 MB (`MAX_PACKET_BYTES`) and is usually tens of KB.
- Pages: at most 50 per file (`TOO_MANY_PAGES`, 2027-01). A very large pack can
  pass 50 pages; the attach step has to check.
- Other 2027-01 errors: `UNSUPPORTED_TYPE`, `INVALID_PNG_FORMAT`, `FILE_NOT_FOUND`.

## Non-Latin text in the PDF

The packet uses pdf-lib's standard fonts (Helvetica), which only cover Latin-1
plus some punctuation. Without a new dependency we now spell Cyrillic, Greek and
other Latin letters in Latin (`Иван` -> `Ivan`, `Łódź` -> `Lódz`). Scripts with no
Latin spelling (Chinese, Japanese, Korean, Arabic, Hebrew, Thai, emoji) still come
out as `?`. A full fix needs `@pdf-lib/fontkit` (new dependency) plus an embedded
Unicode font such as Noto Sans, subset per document; CJK fonts are several MB
before subsetting, so it has to stay inside the 4 MB dispute limit.

## Sources

- disputeEvidenceUpdate, 2026-10: https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/disputeEvidenceUpdate
- disputeEvidenceUpdate, 2027-01 (scope note, `uploadedFiles`): https://shopify.dev/docs/api/admin-graphql/2027-01/mutations/disputeEvidenceUpdate
- ShopifyPaymentsUploadedDisputeFile (2027-01): https://shopify.dev/docs/api/admin-graphql/2027-01/input-objects/ShopifyPaymentsUploadedDisputeFile
- ShopifyPaymentsDisputeFileUploadUpdateInput: https://shopify.dev/docs/api/admin-graphql/latest/input-objects/ShopifyPaymentsDisputeFileUploadUpdateInput
- StagedUploadTargetGenerateUploadResource (`DISPUTE_FILE_UPLOAD`): https://shopify.dev/docs/api/admin-graphql/2027-01/enums/StagedUploadTargetGenerateUploadResource
- REST DisputeFileUpload (types, 4 MB total): https://shopify.dev/docs/api/admin-rest/latest/resources/dispute-file-upload
- Community, gap confirmed by Shopify: https://community.shopify.dev/t/issue-updating-dispute-evidence-with-uncategorizedfile/21919
- Community: https://community.shopify.dev/t/clarification-needed-on-submitting-evidence-to-shopify-via-graphql/18204
- Community: https://community.shopify.dev/t/how-to-retrieve-evidence-and-file-ids-for-disputeevidenceupdate-mutation/20160
- Schemas checked with the introspection proxy `scripts/graphql-check.ts` uses: `https://shopify.dev/admin-graphql-direct-proxy/<version>`.
