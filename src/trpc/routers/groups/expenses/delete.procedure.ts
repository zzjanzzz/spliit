import { deleteExpense } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

export const deleteGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      participantId: z.string().optional(),
    }),
  )
  .mutation(async ({ ctx, input: { expenseId, groupId, participantId } }) => {
    if (
      !(await deleteExpense(groupId, expenseId, {
        participantId,
        accountId: ctx.account?.id,
      }))
    ) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' })
    }
    return {}
  })
