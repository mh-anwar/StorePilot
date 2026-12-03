-- Merchant's own evidence notes per dispute (customer emails, calls), added to the response.
ALTER TABLE "Dispute" ADD COLUMN "evidenceNotes" TEXT;
