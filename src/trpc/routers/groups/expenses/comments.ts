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
    .input(scope.extend({ cursor: z.bigint().positive().nullish() }))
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
            where: cursor ? { sequence: { lt: cursor } } : undefined,
            orderBy: { sequence: 'desc' },
            take: pageSize + 1,
            select: {
              id: true,
              authorId: true,
              authorName: true,
              body: true,
              createdAt: true,
              sequence: true,
            },
          },
        },
      })
      if (!expense) throw new TRPCError({ code: 'NOT_FOUND' })
      const comments = expense.comments.slice(0, pageSize)
      const oldest = comments.at(-1)
      return {
        comments: comments.map(
          ({ id, authorId, authorName, body, createdAt }) => ({
            id,
            authorName,
            body,
            createdAt,
            isMine: authorId !== null && authorId === ctx.account?.id,
          }),
        ),
        nextCursor:
          oldest && expense.comments.length > pageSize
            ? oldest.sequence
            : undefined,
      }
    }),
  markRead: baseProcedure
    .input(scope.extend({ commentId: z.string().refine(isDocumentGroupId) }))
    .mutation(
      async ({
        ctx: { account },
        input: { groupId, expenseId, commentId },
      }) => {
        if (!account) throw new TRPCError({ code: 'UNAUTHORIZED' })

        const [result] = await prisma.$queryRaw<
          { found: boolean; updated: boolean }[]
        >`
        WITH seen AS (
          SELECT c."expenseId", c."sequence"
          FROM "ExpenseComment" AS c
          JOIN "Expense" AS e ON e.id = c."expenseId"
          JOIN "Group" AS g ON g.id = e."groupId"
          WHERE c.id = ${commentId} AND e.id = ${expenseId} AND g.id = ${groupId}
            AND e."trashedAt" IS NULL
            AND (g."deleteAt" IS NULL OR g."deleteAt" > CURRENT_TIMESTAMP)
        ), written AS (
          INSERT INTO "ExpenseCommentRead" ("expenseId", "accountId", "lastReadSequence")
          SELECT "expenseId", ${account.id}, "sequence" FROM seen
          ON CONFLICT ("expenseId", "accountId") DO UPDATE
          SET "lastReadSequence" = EXCLUDED."lastReadSequence"
          WHERE "ExpenseCommentRead"."lastReadSequence" < EXCLUDED."lastReadSequence"
          RETURNING 1
        )
        SELECT EXISTS(SELECT 1 FROM seen) AS found, EXISTS(SELECT 1 FROM written) AS updated
      `
        if (!result.found) throw new TRPCError({ code: 'NOT_FOUND' })
        return { updated: result.updated }
      },
    ),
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
          // Serialize inserts in this thread so later commits cannot sort behind a read marker.
          const [expense] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Expense"
          WHERE id = ${expenseId} AND "groupId" = ${groupId} AND "trashedAt" IS NULL
          FOR NO KEY UPDATE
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
