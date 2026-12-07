import { updateExpense } from '@/lib/api'
import { prisma } from '@/lib/prisma'
import { expenseSubmissionSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const updateGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      expenseFormValues: expenseSubmissionSchema,
      participantId: z.string().optional(),
    }),
  )
  .mutation(
    async ({
      ctx,
      input: { expenseId, groupId, expenseFormValues, participantId },
    }) => {
      const expense = await prisma.$transaction((tx) =>
        updateExpense(
          groupId,
          expenseId,
          expenseFormValues,
          { participantId, accountId: ctx.account?.id },
          tx,
        ),
      )
      return { expenseId: expense.id }
    },
  )
