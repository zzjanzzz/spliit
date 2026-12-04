CREATE TYPE "ReceiptScanStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED');

CREATE TABLE "ReceiptScan" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "useOcr" BOOLEAN NOT NULL,
    "status" "ReceiptScanStatus" NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "result" JSONB,
    CONSTRAINT "ReceiptScan_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ReceiptScan_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ReceiptScan_groupId_createdAt_idx" ON "ReceiptScan"("groupId", "createdAt");
CREATE INDEX "ReceiptScan_status_queuedAt_idx" ON "ReceiptScan"("status", "queuedAt");
