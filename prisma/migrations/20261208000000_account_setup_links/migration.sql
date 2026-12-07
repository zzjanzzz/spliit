ALTER TABLE "Account"
  ALTER COLUMN "passwordHash" DROP NOT NULL,
  ADD COLUMN "setupTokenHash" TEXT,
  ADD COLUMN "setupTokenExpiresAt" TIMESTAMP(3),
  ADD CONSTRAINT "Account_setup_state_check" CHECK (
    ("passwordHash" IS NOT NULL AND "setupTokenHash" IS NULL AND "setupTokenExpiresAt" IS NULL)
    OR
    ("passwordHash" IS NULL AND "setupTokenHash" IS NOT NULL AND "setupTokenExpiresAt" IS NOT NULL)
  );

CREATE UNIQUE INDEX "Account_setupTokenHash_key" ON "Account"("setupTokenHash");
