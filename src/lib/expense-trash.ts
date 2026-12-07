import { ActivityType } from '@/generated/prisma/client'
import {
  authorizeGroupActor,
  expensePayerId,
  lockGroupMemberships,
  type GroupActor,
} from '@/lib/account-membership'
import { lockDocuments } from '@/lib/document-access'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { requireExpenseWrite } from '@/lib/security-usage'
import { TRPCError } from '@trpc/server'

const retentionHours = 7 * 24

export function listTrashedExpenses(
  groupId: string,
  offset: number,
  limit: number,
) {
  return prisma.$queryRaw<
    {
      id: string
      title: string
      amount: number
      paidById: string
      trashedAt: Date
      expiresAt: Date
    }[]
  >`
    SELECT e.id, e.title, e.amount, e."paidById", e."trashedAt",
           e."trashedAt" + make_interval(hours => ${retentionHours}::int) AS "expiresAt"
    FROM "Expense" e JOIN "Group" g ON g.id = e."groupId"
    WHERE e."groupId" = ${groupId} AND g."deleteAt" IS NULL
      AND e."trashedAt" > CURRENT_TIMESTAMP - make_interval(hours => ${retentionHours}::int)
    ORDER BY e."trashedAt" DESC, e.id
    OFFSET ${offset} LIMIT ${limit}
  `
}

export function restoreTrashedExpense(
  groupId: string,
  expenseId: string,
  actor: GroupActor = {},
) {
  return prisma.$transaction(async (tx) => {
    const group = await lockGroupMemberships(tx, groupId)
    if (!group || group.deleteAt) throw new TRPCError({ code: 'NOT_FOUND' })
    await requireExpenseWrite(tx, groupId)
    const payer = await expensePayerId(tx, groupId, expenseId)
    if (!payer) throw new TRPCError({ code: 'NOT_FOUND' })
    const participantId = await authorizeGroupActor(tx, groupId, actor, [payer])
    const [restored] = await tx.$queryRaw<{ title: string }[]>`
      UPDATE "Expense" e SET "trashedAt" = NULL
      FROM "Group" g
      WHERE e.id = ${expenseId} AND e."groupId" = ${groupId} AND g.id = e."groupId" AND g."deleteAt" IS NULL
        AND e."trashedAt" > CURRENT_TIMESTAMP - make_interval(hours => ${retentionHours}::int)
      RETURNING e.title
    `
    if (!restored) throw new TRPCError({ code: 'NOT_FOUND' })
    await tx.activity.create({
      data: {
        id: randomId(),
        groupId,
        expenseId,
        participantId,
        activityType: ActivityType.RESTORE_EXPENSE,
        data: restored.title,
      },
    })
  })
}

export async function purgeExpiredExpenses() {
  await prisma.$transaction(async (tx) => {
    await lockDocuments(tx)
    const expired = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Expense"
      WHERE "trashedAt" <= CURRENT_TIMESTAMP - make_interval(hours => ${retentionHours}::int)
      ORDER BY "trashedAt" LIMIT 200 FOR UPDATE SKIP LOCKED
    `
    if (!expired.length) return
    const ids = expired.map(({ id }) => id)
    await tx.expenseDocument.deleteMany({ where: { expenseId: { in: ids } } })
    await tx.expense.deleteMany({ where: { id: { in: ids } } })
  })
}
