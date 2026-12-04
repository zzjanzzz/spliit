import { updateExpenseReceipt } from '@/lib/expense-receipt'
import { receiptItemsSchema } from '@/lib/receipt-items'
import { baseProcedure, createTRPCRouter } from '@/trpc/init'
import { createGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/create.procedure'
import { deleteGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/delete.procedure'
import { getGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/get.procedure'
import { listGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/list.procedure'
import { updateGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/update.procedure'
import { z } from 'zod'

export const groupExpensesRouter = createTRPCRouter({
  list: listGroupExpensesProcedure,
  get: getGroupExpenseProcedure,
  create: createGroupExpenseProcedure,
  update: updateGroupExpenseProcedure,
  updateReceipt: baseProcedure
    .input(
      z.object({
        groupId: z.string().min(1).max(64),
        expenseId: z.string().min(1).max(64),
        participantId: z.string().max(64).optional(),
        version: z.uuid(),
        items: receiptItemsSchema,
      }),
    )
    .mutation(({ input }) => updateExpenseReceipt(input)),
  delete: deleteGroupExpenseProcedure,
})
