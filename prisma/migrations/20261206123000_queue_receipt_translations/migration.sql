CREATE TABLE "ReceiptTranslationJob" (
  "id" TEXT PRIMARY KEY,
  "groupId" TEXT NOT NULL REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "scanId" TEXT REFERENCES "ReceiptScan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expenseId" TEXT REFERENCES "ExpenseReceipt"("expenseId") ON DELETE CASCADE ON UPDATE CASCADE,
  "targetLocale" TEXT NOT NULL,
  "status" "ReceiptScanStatus" NOT NULL DEFAULT 'QUEUED',
  "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseUntil" TIMESTAMPTZ(3),
  "names" JSONB NOT NULL,
  "result" JSONB,
  CONSTRAINT "ReceiptTranslationJob_one_source" CHECK (("scanId" IS NULL) <> ("expenseId" IS NULL))
);

CREATE UNIQUE INDEX "ReceiptTranslationJob_scanId_targetLocale_key" ON "ReceiptTranslationJob"("scanId", "targetLocale");
CREATE UNIQUE INDEX "ReceiptTranslationJob_expenseId_targetLocale_key" ON "ReceiptTranslationJob"("expenseId", "targetLocale");
CREATE INDEX "ReceiptTranslationJob_status_queuedAt_idx" ON "ReceiptTranslationJob"("status", "queuedAt");
CREATE INDEX "ReceiptTranslationJob_groupId_status_idx" ON "ReceiptTranslationJob"("groupId", "status");
