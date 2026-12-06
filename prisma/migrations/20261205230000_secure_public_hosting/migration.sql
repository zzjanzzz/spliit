CREATE TABLE "DocumentUpload" (
  id TEXT PRIMARY KEY,
  "groupId" TEXT NOT NULL REFERENCES "Group"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  bytes INTEGER NOT NULL,
  "expiresAt" TIMESTAMP(3)
);
CREATE INDEX "DocumentUpload_groupId_idx" ON "DocumentUpload"("groupId");
CREATE INDEX "ExpenseDocument_url_idx" ON "ExpenseDocument"(url);
CREATE TABLE "SecurityUsage" (
  bucket TEXT NOT NULL,
  scope TEXT NOT NULL,
  "window" TIMESTAMP(3) NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, scope, "window")
);
CREATE INDEX "SecurityUsage_window_idx" ON "SecurityUsage"("window");
