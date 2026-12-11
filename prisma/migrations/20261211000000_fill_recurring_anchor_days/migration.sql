UPDATE "RecurringExpenseLink" AS link
SET "anchorDay" = EXTRACT(DAY FROM expense."expenseDate")::INTEGER
FROM "Expense" AS expense
WHERE link."currentFrameExpenseId" = expense.id
  AND link."anchorDay" IS NULL
  AND expense."recurrenceRule" IN ('MONTHLY', 'YEARLY');
