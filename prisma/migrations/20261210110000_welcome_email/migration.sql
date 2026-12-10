-- One welcome email per shop, sent by the hourly email run.
ALTER TABLE "Shop" ADD COLUMN "welcomeSentAt" DATETIME;
