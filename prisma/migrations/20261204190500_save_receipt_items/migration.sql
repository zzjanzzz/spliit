ALTER TABLE "ReceiptScan" ADD COLUMN "draft" JSONB;

CREATE TABLE "ExpenseReceipt" (
    "expenseId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "version" TEXT NOT NULL,
    CONSTRAINT "ExpenseReceipt_pkey" PRIMARY KEY ("expenseId"),
    CONSTRAINT "ExpenseReceipt_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
