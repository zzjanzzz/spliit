import { bulkAddParticipants, bulkAddSchema } from '@/lib/bulk-expenses'
import { updateExpenseReceipt } from '@/lib/expense-receipt'
import { listTrashedExpenses, restoreTrashedExpense } from '@/lib/expense-trash'
import { receiptItemsSchema } from '@/lib/receipt-items'
import { baseProcedure, createTRPCRouter } from '@/trpc/init'
import { expenseCommentsRouter } from '@/trpc/routers/groups/expenses/comments'
import { createGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/create.procedure'
import { deleteGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/delete.procedure'
import { getGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/get.procedure'
import { listGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/list.procedure'
import { updateGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/update.procedure'
import { z } from 'zod'

export const groupExpensesRouter = createTRPCRouter({
  list: listGroupExpensesProcedure,
  comments: expenseCommentsRouter,
  get: getGroupExpenseProcedure,
  create: createGroupExpenseProcedure,
  update: updateGroupExpenseProcedure,
  bulkAddParticipants: baseProcedure
    .input(bulkAddSchema)
    .mutation(({ ctx, input }) => bulkAddParticipants(input, ctx.account?.id)),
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
    .mutation(({ ctx, input }) =>
      updateExpenseReceipt({ ...input, accountId: ctx.account?.id }),
    ),
  delete: deleteGroupExpenseProcedure,
  trash: baseProcedure
    .input(
      z.object({
        groupId: z.string().min(1).max(64),
        page: z.number().int().min(0).max(9999),
      }),
    )
    .query(async ({ input: { groupId, page } }) => {
      const size = 25
      const rows = await listTrashedExpenses(groupId, page * size, size + 1)
      return { expenses: rows.slice(0, size), hasNextPage: rows.length > size }
    }),
  restore: baseProcedure
    .input(
      z.object({
        groupId: z.string().min(1).max(64),
        expenseId: z.string().min(1).max(64),
        participantId: z.string().max(64).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      restoreTrashedExpense(input.groupId, input.expenseId, {
        participantId: input.participantId,
        accountId: ctx.account?.id,
      }),
    ),
})
