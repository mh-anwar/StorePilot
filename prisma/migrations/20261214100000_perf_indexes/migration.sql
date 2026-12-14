-- Indexes for the hot read paths (sweep 2026-12-10: S37, S38, S39, S45).

-- DropIndex
DROP INDEX "Dispute_shopId_status_idx";

-- DropIndex
DROP INDEX "Job_shopId_idx";

-- CreateIndex
CREATE INDEX "Dispute_shopId_status_evidenceDueBy_idx" ON "Dispute"("shopId", "status", "evidenceDueBy");

-- CreateIndex
CREATE INDEX "Dispute_shopId_initiatedAt_idx" ON "Dispute"("shopId", "initiatedAt");

-- CreateIndex
CREATE INDEX "Dispute_reason_status_evidenceSentOn_idx" ON "Dispute"("reason", "status", "evidenceSentOn");

-- CreateIndex
CREATE INDEX "Activity_disputeId_createdAt_idx" ON "Activity"("disputeId", "createdAt");

-- CreateIndex
CREATE INDEX "Job_shopId_kind_status_idx" ON "Job"("shopId", "kind", "status");

