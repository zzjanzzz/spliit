import { createExpense } from '@/lib/api'
import { isDocumentFileId } from '@/lib/expense-document-url'
import { expenseSubmissionSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const createGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      expenseFormValues: expenseSubmissionSchema,
      participantId: z.string().optional(),
      receiptScanId: z.string().refine(isDocumentFileId).optional(),
      receiptDraftId: z.uuid().optional(),
      // Minted by the form with `randomId()` (a 21-character nanoid) so the
      // split it previews is the one the saved expense gets. Optional so
      // other callers keep getting a server-minted id.
      expenseId: z
        .string()
        .regex(/^[A-Za-z0-9_-]{21}$/)
        .optional(),
    }),
  )
  .mutation(
    async ({
      ctx,
      input: {
        groupId,
        expenseFormValues,
        participantId,
        expenseId,
        receiptScanId,
        receiptDraftId,
      },
    }) => {
      const expense = await createExpense(expenseFormValues, groupId, {
        participantId,
        accountId: ctx.account?.id,
        expenseId,
        receiptScanId,
        receiptDraftId,
      })
      return { expenseId: expense.id }
    },
  )
