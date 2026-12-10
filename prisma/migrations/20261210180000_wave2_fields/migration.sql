-- AlterTable
ALTER TABLE "Shop" ADD COLUMN "aiTrialUsedAt" DATETIME;
ALTER TABLE "Shop" ADD COLUMN "timezone" TEXT;

-- AlterTable
ALTER TABLE "Dispute" ADD COLUMN "outcomeEmailedAt" DATETIME;
