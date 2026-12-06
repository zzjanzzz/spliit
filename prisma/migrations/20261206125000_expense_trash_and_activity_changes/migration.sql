ALTER TABLE "Expense" ADD COLUMN "trashedAt" TIMESTAMPTZ(3);
CREATE INDEX "Expense_trashedAt_idx" ON "Expense"("trashedAt");
ALTER TABLE "Activity" ADD COLUMN "changes" JSONB;
ALTER TYPE "ActivityType" ADD VALUE 'TRASH_EXPENSE';
ALTER TYPE "ActivityType" ADD VALUE 'RESTORE_EXPENSE';
