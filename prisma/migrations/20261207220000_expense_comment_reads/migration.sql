BEGIN;

CREATE SEQUENCE "ExpenseComment_sequence_seq" AS BIGINT;
ALTER TABLE "ExpenseComment" ADD COLUMN "sequence" BIGINT;

WITH ordered AS (
    SELECT id, row_number() OVER (ORDER BY "createdAt", id) AS sequence
    FROM "ExpenseComment"
)
UPDATE "ExpenseComment" AS comment
SET "sequence" = ordered.sequence
FROM ordered
WHERE comment.id = ordered.id;

SELECT setval('"ExpenseComment_sequence_seq"', COALESCE(MAX("sequence"), 0) + 1, false)
FROM "ExpenseComment";

ALTER TABLE "ExpenseComment"
    ALTER COLUMN "sequence" SET DEFAULT nextval('"ExpenseComment_sequence_seq"'),
    ALTER COLUMN "sequence" SET NOT NULL;
ALTER SEQUENCE "ExpenseComment_sequence_seq" OWNED BY "ExpenseComment"."sequence";

DROP INDEX "ExpenseComment_expenseId_createdAt_id_idx";
CREATE INDEX "ExpenseComment_expenseId_sequence_idx" ON "ExpenseComment"("expenseId", "sequence" DESC);

CREATE TABLE "ExpenseCommentRead" (
    "expenseId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "lastReadSequence" BIGINT NOT NULL,
    CONSTRAINT "ExpenseCommentRead_pkey" PRIMARY KEY ("expenseId", "accountId"),
    CONSTRAINT "ExpenseCommentRead_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ExpenseCommentRead_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ExpenseCommentRead_accountId_idx" ON "ExpenseCommentRead"("accountId");

COMMIT;
