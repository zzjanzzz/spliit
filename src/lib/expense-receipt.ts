import { randomUUID } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import {
  logExpenseChanges,
  readExpenseChangesSnapshot,
} from '@/lib/expense-activity'
import { availableGroup } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import {
  getReceiptAllocation,
  matchesReceiptAllocation,
  type SavedReceiptItems,
} from '@/lib/receipt-items'
import { requireExpenseWrite } from '@/lib/security-usage'
import { TRPCError } from '@trpc/server'

export async function getExpenseReceipt(
  groupId: string,
  expenseId: string,
  tx: Prisma.TransactionClient = prisma,
) {
  const [receipt] = await tx.$queryRaw<
    { items: SavedReceiptItems; version: string }[]
  >`
    SELECT r.items, r.version FROM "ExpenseReceipt" r JOIN "Expense" e ON e.id = r."expenseId"
    JOIN "Group" g ON g.id = e."groupId"
    WHERE e."groupId" = ${groupId} AND e.id = ${expenseId} AND e."trashedAt" IS NULL
      AND (g."deleteAt" IS NULL OR g."deleteAt" > CURRENT_TIMESTAMP)
  `
  return receipt ?? null
}

export async function saveExpenseReceipt(
  tx: Prisma.TransactionClient,
  expenseId: string,
  items: SavedReceiptItems,
) {
  await tx.$executeRaw`
    INSERT INTO "ExpenseReceipt" ("expenseId", items, version)
    VALUES (${expenseId}, ${JSON.stringify(items)}::jsonb, ${randomUUID()})
    ON CONFLICT ("expenseId") DO UPDATE SET items = EXCLUDED.items, version = EXCLUDED.version
  `
}

export async function lockExpenseForReceipt(
  tx: Prisma.TransactionClient,
  groupId: string,
  expenseId: string,
) {
  const [expense] = await tx.$queryRaw<{ title: string; amount: number }[]>`
    SELECT e.title, e.amount FROM "Expense" e JOIN "Group" g ON g.id = e."groupId"
    WHERE e."groupId" = ${groupId} AND e.id = ${expenseId} AND e."trashedAt" IS NULL
      AND (g."deleteAt" IS NULL OR g."deleteAt" > CURRENT_TIMESTAMP)
    FOR UPDATE OF e
  `
  if (!expense) throw new TRPCError({ code: 'NOT_FOUND' })
  return expense
}

export function requireMatchingReceipt(
  items: SavedReceiptItems,
  participantIds: string[],
  expense: Parameters<typeof matchesReceiptAllocation>[1],
) {
  const allocation = getReceiptAllocation(items, participantIds)
  if (!allocation || !matchesReceiptAllocation(allocation, expense)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Receipt amounts and expense split must match.',
    })
  }
}

export function updateExpenseReceipt({
  groupId,
  expenseId,
  participantId,
  items,
  version,
}: {
  groupId: string
  expenseId: string
  participantId?: string
  items: SavedReceiptItems
  version: string
}) {
  return prisma.$transaction(async (tx) => {
    if (!(await availableGroup(groupId, true, tx)))
      throw new TRPCError({ code: 'NOT_FOUND' })
    await requireExpenseWrite(tx, groupId)
    const expense = await lockExpenseForReceipt(tx, groupId, expenseId)
    const previous = await getExpenseReceipt(groupId, expenseId, tx)
    if (previous?.version !== version) {
      throw new TRPCError({ code: 'CONFLICT' })
    }
    const group = await tx.group.findUnique({
      where: { id: groupId },
      include: { participants: { select: { id: true } } },
    })
    if (!group || group.deleteAt) throw new TRPCError({ code: 'NOT_FOUND' })
    const allocation = getReceiptAllocation(
      items,
      group.participants.map(({ id }) => id),
    )
    if (!allocation) throw new TRPCError({ code: 'BAD_REQUEST' })
    const before = await readExpenseChangesSnapshot(tx, groupId, expenseId)
    await tx.expensePaidFor.deleteMany({ where: { expenseId } })
    await tx.expense.update({
      where: { id: expenseId, groupId },
      data: {
        amount: allocation.amount,
        splitMode: 'BY_AMOUNT',
        ...(expense.amount !== allocation.amount && {
          originalAmount: null,
          originalCurrency: null,
          conversionRate: null,
        }),
        paidFor: {
          createMany: {
            data: allocation.paidFor.map(({ participant, shares }) => ({
              participantId: participant,
              shares,
            })),
          },
        },
      },
    })
    await saveExpenseReceipt(tx, expenseId, items)
    await logExpenseChanges(tx, {
      groupId,
      expenseId,
      participantId,
      title: expense.title,
      before,
    })
  })
}
