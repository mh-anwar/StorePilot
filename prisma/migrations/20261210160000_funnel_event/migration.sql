-- Anonymous funnel counts for the public demo. No IPs, user agents or cookies.
CREATE TABLE "FunnelEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "shopId" TEXT,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "meta" TEXT
);

-- CreateIndex
CREATE INDEX "FunnelEvent_at_idx" ON "FunnelEvent"("at");
