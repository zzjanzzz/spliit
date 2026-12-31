import { getGroupExpenses } from '@/lib/api'
import { splitVersion } from '@/lib/bulk-expenses'
import { prisma } from '@/lib/prisma'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const listGroupExpensesProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1).max(64),
      cursor: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      filter: z.string().max(200).optional(),
      payerId: z.string().min(1).max(64).optional(),
      kind: z.enum(['expense', 'reimbursement']).optional(),
    }),
  )
  .query(
    async ({
      ctx,
      input: { groupId, cursor = 0, limit = 10, filter, payerId, kind },
    }) => {
      const expenses = await getGroupExpenses(groupId, {
        offset: cursor,
        length: limit + 1,
        filter,
        payerId,
        isReimbursement:
          kind === undefined ? undefined : kind === 'reimbursement',
      })
      const page = expenses.slice(0, limit)
      const accountId = ctx.account?.id ?? null
      const pageDetails = page.length
        ? await prisma.$queryRaw<
            {
              expenseId: string
              hasReceipt: boolean
              commentCount: number
              unreadCommentCount: number
            }[]
          >`
          SELECT page.id AS "expenseId",
                 EXISTS (SELECT 1 FROM "ExpenseReceipt" AS receipt
                         WHERE receipt."expenseId" = page.id) AS "hasReceipt",
                 count(c.id)::int AS "commentCount",
                 count(c.id) FILTER (
                   WHERE ${accountId}::text IS NOT NULL
                     AND c."authorId" IS DISTINCT FROM ${accountId}::text
                     AND c."sequence" > COALESCE(r."lastReadSequence", 0)
                 )::int AS "unreadCommentCount"
          FROM unnest(${page.map(({ id }) => id)}::text[]) AS page(id)
          LEFT JOIN "ExpenseComment" AS c ON c."expenseId" = page.id
          LEFT JOIN "ExpenseCommentRead" AS r
            ON r."expenseId" = c."expenseId" AND r."accountId" = ${accountId}::text
          GROUP BY page.id
        `
        : []
      const detailsByExpense = new Map(
        pageDetails.map((details) => [details.expenseId, details]),
      )
      return {
        expenses: page.map((expense) => ({
          ...expense,
          hasReceipt: detailsByExpense.get(expense.id)?.hasReceipt ?? false,
          splitVersion: splitVersion({
            ...expense,
            paidById: expense.paidBy.id,
            paidFor: expense.paidFor.map(({ participant, shares }) => ({
              participantId: participant.id,
              shares,
            })),
          }),
          createdAt: new Date(expense.createdAt),
          expenseDate: new Date(expense.expenseDate),
          commentCount: detailsByExpense.get(expense.id)?.commentCount ?? 0,
          unreadCommentCount:
            detailsByExpense.get(expense.id)?.unreadCommentCount ?? 0,
        })),
        hasMore: !!expenses[limit],
        nextCursor: cursor + limit,
      }
    },
  )
