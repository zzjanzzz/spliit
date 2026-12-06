ALTER TABLE "ReceiptScan"
  ADD COLUMN "preserveImageDetail" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "diagnostics" JSONB;
