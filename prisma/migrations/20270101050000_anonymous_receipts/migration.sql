-- A skipped request belongs to a reinstalled shop. Only unlink completed erasures.
UPDATE "GdprRequest" SET "shopDomain" = ''
WHERE "topic" = 'shop/redact' AND "status" = 'completed';
