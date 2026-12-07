import { lockGroupMemberships } from '@/lib/account-membership'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { EXPENSE_COMMENT_MAX } from '@/lib/schemas'
import { requireExpenseCommentWrite } from '@/lib/security-usage'
import { baseProcedure, createTRPCRouter } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

const scope = z.object({
  groupId: z.string().refine(isDocumentGroupId),
  expenseId: z.string().refine(isDocumentGroupId),
})
const pageSize = 25

export const expenseCommentsRouter = createTRPCRouter({
  list: baseProcedure
    .input(
      scope.extend({
        cursor: z
          .object({ createdAt: z.date(), id: z.string().max(64) })
          .nullish(),
      }),
    )
    .query(async ({ ctx, input: { groupId, expenseId, cursor } }) => {
      const expense = await prisma.expense.findUnique({
        where: {
          id: expenseId,
          groupId,
          trashedAt: null,
          group: availableGroupWhere(),
        },
        select: {
          comments: {
            where: cursor
              ? {
                  OR: [
                    { createdAt: { lt: cursor.createdAt } },
                    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                  ],
                }
              : undefined,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: pageSize + 1,
            select: {
              id: true,
              authorId: true,
              authorName: true,
              body: true,
              createdAt: true,
            },
          },
        },
      })
      if (!expense) throw new TRPCError({ code: 'NOT_FOUND' })
      const comments = expense.comments.slice(0, pageSize)
      const oldest = comments.at(-1)
      return {
        comments: comments.map(({ authorId, ...comment }) => ({
          ...comment,
          isMine: authorId !== null && authorId === ctx.account?.id,
        })),
        nextCursor:
          oldest && expense.comments.length > pageSize
            ? { id: oldest.id, createdAt: oldest.createdAt }
            : undefined,
      }
    }),
  post: baseProcedure
    .input(
      scope.extend({ body: z.string().trim().min(1).max(EXPENSE_COMMENT_MAX) }),
    )
    .mutation(
      async ({ ctx: { account }, input: { groupId, expenseId, body } }) => {
        if (!account) throw new TRPCError({ code: 'UNAUTHORIZED' })
        await prisma.$transaction(async (tx) => {
          const group = await lockGroupMemberships(tx, groupId)
          if (!group || group.deleteAt)
            throw new TRPCError({ code: 'NOT_FOUND' })
          const [expense] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Expense"
          WHERE id = ${expenseId} AND "groupId" = ${groupId} AND "trashedAt" IS NULL
          FOR SHARE
        `
          if (!expense) throw new TRPCError({ code: 'NOT_FOUND' })
          await requireExpenseCommentWrite(tx, account.id)

          const membership = await tx.accountMembership.findUnique({
            where: { groupId_accountId: { groupId, accountId: account.id } },
            select: { participant: { select: { name: true } } },
          })
          await tx.expenseComment.create({
            data: {
              id: randomId(),
              expenseId,
              authorId: account.id,
              authorName: membership?.participant.name ?? account.username,
              body,
            },
          })
        })
        return { posted: true }
      },
    ),
})
