CREATE TABLE "AdminSession" (
  "tokenHash" TEXT NOT NULL PRIMARY KEY,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");
