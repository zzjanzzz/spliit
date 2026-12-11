import { getGroupExpenses } from '@/lib/api'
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
      const commentCounts = page.length
        ? await prisma.$queryRaw<
            {
              expenseId: string
              commentCount: number
              unreadCommentCount: number
            }[]
          >`
          SELECT c."expenseId",
                 count(*)::int AS "commentCount",
                 count(*) FILTER (
                   WHERE ${accountId}::text IS NOT NULL
                     AND c."authorId" IS DISTINCT FROM ${accountId}::text
                     AND c."sequence" > COALESCE(r."lastReadSequence", 0)
                 )::int AS "unreadCommentCount"
          FROM "ExpenseComment" AS c
          LEFT JOIN "ExpenseCommentRead" AS r
            ON r."expenseId" = c."expenseId" AND r."accountId" = ${accountId}::text
          WHERE c."expenseId" = ANY(${page.map(({ id }) => id)}::text[])
          GROUP BY c."expenseId"
        `
        : []
      const countsByExpense = new Map(
        commentCounts.map((counts) => [counts.expenseId, counts]),
      )
      return {
        expenses: page.map((expense) => ({
          ...expense,
          createdAt: new Date(expense.createdAt),
          expenseDate: new Date(expense.expenseDate),
          commentCount: countsByExpense.get(expense.id)?.commentCount ?? 0,
          unreadCommentCount:
            countsByExpense.get(expense.id)?.unreadCommentCount ?? 0,
        })),
        hasMore: !!expenses[limit],
        nextCursor: cursor + limit,
      }
    },
  )
