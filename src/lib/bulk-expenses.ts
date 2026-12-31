import { createHash } from 'node:crypto'
import { ActivityType } from '@/generated/prisma/client'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { authorizeGroupActor, lockGroupMemberships } from './account-membership'
import {
  extendSplit,
  GROUP_EXPENSE_WRITES_PER_HOUR,
  reviewedSplit,
} from './bulk-split'
import { prisma } from './prisma'
import { randomId } from './random'
import { requireExpenseWrite } from './security-usage'
import { hasInvalidStoredSplit, type ShareInput } from './shares'

const id = z.string().min(1).max(64)
export const bulkAddSchema = z.object({
  groupId: id,
  currency: z.string().max(5),
  currencyCode: z.string().max(3).nullable(),
  participantId: id.optional(),
  participantIds: z
    .array(id)
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
  expenses: z
    .array(
      z.object({
        id,
        version: z.string().length(43),
        reviewedShares: z
          .array(z.int().positive().max(2_147_483_647))
          .min(1)
          .max(100)
          .optional(),
      }),
    )
    .min(1)
    .max(GROUP_EXPENSE_WRITES_PER_HOUR)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
})

// Compare the fields behind the preview, independent of database row order.
export function splitVersion(
  expense: ShareInput & {
    title: string
    expenseDate: Date
    paidById: string
  },
) {
  const rows = expense.paidFor
    .map(({ participantId, shares }) => [participantId, shares])
    .sort()
  return createHash('sha256')
    .update(
      JSON.stringify([
        expense.id,
        expense.title,
        expense.expenseDate,
        expense.paidById,
        expense.amount,
        expense.splitMode,
        rows,
      ]),
    )
    .digest('base64url')
}

export function bulkAddParticipants(
  {
    groupId,
    currency,
    currencyCode,
    participantId,
    participantIds,
    expenses,
  }: z.infer<typeof bulkAddSchema>,
  accountId?: string,
) {
  return prisma.$transaction(async (tx) => {
    const group = await lockGroupMemberships(tx, groupId)
    if (!group || group.deleteAt) throw new TRPCError({ code: 'NOT_FOUND' })
    const actor = await authorizeGroupActor(tx, groupId, {
      participantId,
      accountId,
    })
    const currentGroup = await tx.group.findUniqueOrThrow({
      where: { id: groupId },
      select: {
        currency: true,
        currencyCode: true,
        participants: { select: { id: true, name: true } },
      },
    })
    if (
      currency !== currentGroup.currency ||
      currencyCode !== currentGroup.currencyCode
    )
      throw new TRPCError({ code: 'CONFLICT' })
    const names = new Map(currentGroup.participants.map((p) => [p.id, p.name]))
    if (participantIds.some((id) => !names.has(id)))
      throw new TRPCError({ code: 'BAD_REQUEST' })

    await requireExpenseWrite(tx, groupId, expenses.length)
    const requests = new Map(expenses.map((row) => [row.id, row]))
    const ids = [...requests.keys()]
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Expense" WHERE "groupId" = ${groupId}
        AND id = ANY(${ids}::text[]) AND "trashedAt" IS NULL AND NOT "isReimbursement"
      ORDER BY id FOR UPDATE
    `
    if (locked.length !== ids.length) throw new TRPCError({ code: 'CONFLICT' })
    const current = await tx.expense.findMany({
      where: { groupId, id: { in: ids } },
      select: {
        id: true,
        title: true,
        amount: true,
        expenseDate: true,
        paidById: true,
        splitMode: true,
        paidFor: { select: { participantId: true, shares: true } },
        receipt: { select: { expenseId: true } },
      },
    })
    const updates = current.map((expense) => {
      const request = requests.get(expense.id)!
      if (
        expense.receipt ||
        hasInvalidStoredSplit(expense) ||
        expense.paidFor.some((row) => !names.has(row.participantId)) ||
        splitVersion(expense) !== request.version
      )
        throw new TRPCError({ code: 'CONFLICT' })
      const rows = extendSplit(expense, participantIds)
      const paidFor =
        rows && reviewedSplit(expense, rows, request.reviewedShares)
      if (!paidFor || paidFor.length > 100)
        throw new TRPCError({ code: 'BAD_REQUEST' })
      return { expense, paidFor }
    })

    await tx.expensePaidFor.deleteMany({ where: { expenseId: { in: ids } } })
    await tx.expensePaidFor.createMany({
      data: updates.flatMap(({ expense, paidFor }) =>
        paidFor.map((row) => ({ ...row, expenseId: expense.id })),
      ),
    })
    // Same shares snapshot format as logExpenseChanges, without reading full
    // documents and receipts twice for every expense in the batch.
    const snapshot = (rows: ShareInput['paidFor']) =>
      rows
        .map(({ participantId: id, shares }) => ({
          id,
          name: names.get(id)!,
          shares,
        }))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
    await tx.activity.createMany({
      data: updates.map(({ expense, paidFor }) => ({
        id: randomId(),
        groupId,
        expenseId: expense.id,
        participantId: actor,
        activityType: ActivityType.UPDATE_EXPENSE,
        data: expense.title,
        changes: [
          {
            field: 'shares',
            before: snapshot(expense.paidFor),
            after: snapshot(paidFor),
          },
        ],
      })),
    })
    return { updated: updates.length }
  })
}
