import 'server-only'
import { randomUUID } from 'node:crypto'
import { ActivityType, type Prisma } from '@/generated/prisma/client'
import { lockGroupMemberships } from '@/lib/account-membership'
import {
  logExpenseChanges,
  readExpenseChangesSnapshot,
} from '@/lib/expense-activity'
import { saveExpenseReceipt } from '@/lib/expense-receipt'
import {
  mergeExpenseAllocation,
  mergeParticipantId,
  mergeReceiptItems,
  sameMonetaryShares,
  type ParticipantMerge,
} from '@/lib/merge-participant-allocations'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { getReceiptAllocation, receiptItemsSchema } from '@/lib/receipt-items'
import type { ReceiptDraft } from '@/lib/receipt-queue'

class MergeBlocked extends Error {}

async function moveReceiptDrafts(
  tx: Prisma.TransactionClient,
  groupId: string,
  merge: ParticipantMerge,
) {
  const withItem = JSON.stringify([{ participants: [merge.sourceId] }])
  const withWholeReceipt = JSON.stringify([merge.sourceId])
  const drafts = await tx.$queryRaw<{ id: string; draft: ReceiptDraft }[]>`
    SELECT id, draft FROM "ReceiptScan"
    WHERE "groupId" = ${groupId}
      AND (draft->'items' @> ${withItem}::jsonb OR draft->'wholeReceiptParticipants' @> ${withWholeReceipt}::jsonb)
    FOR UPDATE
  `
  for (const { id, draft } of drafts) {
    const updated = {
      ...draft,
      id: randomUUID(),
      items: mergeReceiptItems(draft.items, merge),
      wholeReceiptParticipants: draft.wholeReceiptParticipants && [
        ...new Set(
          draft.wholeReceiptParticipants.map((participant) =>
            mergeParticipantId(participant, merge),
          ),
        ),
      ],
    }
    await tx.$executeRaw`UPDATE "ReceiptScan" SET draft = ${JSON.stringify(updated)}::jsonb WHERE id = ${id}`
  }
}

export async function mergeGroupParticipants(
  groupId: string,
  merge: ParticipantMerge,
) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const group = await lockGroupMemberships(tx, groupId, true)
        if (!group || group.deleteAt) return 'unavailable'
        const { sourceId, keepId } = merge
        const participants = await tx.participant.findMany({
          where: { groupId },
          select: {
            id: true,
            name: true,
            membership: { select: { accountId: true } },
          },
        })
        const source = participants.find(({ id }) => id === sourceId)
        const keep = participants.find(({ id }) => id === keepId)
        if (
          !source?.membership ||
          !keep ||
          keep.membership ||
          sourceId === keepId
        )
          return 'mergeConflict'
        const participantIds = participants
          .filter(({ id }) => id !== sourceId)
          .map(({ id }) => id)

        const expenses = await tx.expense.findMany({
          where: {
            groupId,
            OR: [
              { paidById: sourceId },
              { paidFor: { some: { participantId: sourceId } } },
              {
                receipt: {
                  items: { array_contains: [{ participants: [sourceId] }] },
                },
              },
            ],
          },
          select: {
            id: true,
            title: true,
            amount: true,
            paidById: true,
            splitMode: true,
            paidFor: { select: { participantId: true, shares: true } },
            receipt: { select: { items: true } },
          },
        })

        for (const expense of expenses) {
          const merged = mergeExpenseAllocation(expense, merge)
          if (!merged) throw new MergeBlocked()
          const before = await readExpenseChangesSnapshot(
            tx,
            groupId,
            expense.id,
          )
          let { paidFor, splitMode } = merged
          if (expense.receipt) {
            const parsed = receiptItemsSchema.safeParse(expense.receipt.items)
            if (!parsed.success) throw new MergeBlocked()
            const items = mergeReceiptItems(parsed.data, merge)
            const allocation = getReceiptAllocation(items, participantIds)
            if (!allocation || allocation.amount !== expense.amount)
              throw new MergeBlocked()
            paidFor = allocation.paidFor.map(({ participant, shares }) => ({
              participantId: participant,
              shares,
            }))
            splitMode = 'BY_AMOUNT'
            if (
              !sameMonetaryShares(
                merged.exactShares,
                new Map(
                  paidFor.map(({ participantId, shares }) => [
                    participantId,
                    shares,
                  ]),
                ),
              )
            )
              throw new MergeBlocked()
            if (
              parsed.data.some((item) => item.participants.includes(sourceId))
            )
              await saveExpenseReceipt(tx, expense.id, items)
          }
          await tx.expensePaidFor.deleteMany({
            where: { expenseId: expense.id },
          })
          await tx.expense.update({
            where: { id: expense.id, groupId },
            data: {
              paidById: mergeParticipantId(expense.paidById, merge),
              splitMode,
              ...(paidFor.length && {
                paidFor: { createMany: { data: paidFor } },
              }),
            },
          })
          await logExpenseChanges(tx, {
            groupId,
            expenseId: expense.id,
            title: expense.title,
            before,
          })
        }

        await moveReceiptDrafts(tx, groupId, merge)
        await tx.activity.updateMany({
          where: { groupId, participantId: sourceId },
          data: { participantId: keepId },
        })
        await tx.accountMembership.update({
          where: {
            groupId_accountId: {
              groupId,
              accountId: source.membership.accountId,
            },
          },
          data: { participantId: keepId },
        })
        // Participant deletion cascades to expense rows. Refuse it if any
        // reference remains, including inconsistent legacy data in other groups.
        const remaining = await tx.expense.findFirst({
          where: {
            OR: [
              { paidById: sourceId },
              { paidFor: { some: { participantId: sourceId } } },
            ],
          },
          select: { id: true },
        })
        if (remaining) throw new MergeBlocked()
        await tx.participant.delete({ where: { id: sourceId, groupId } })
        await tx.activity.create({
          data: {
            id: randomId(),
            groupId,
            activityType: ActivityType.UPDATE_GROUP,
            data: `${source.name} → ${keep.name}`,
          },
        })
        return 'merged'
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (error instanceof MergeBlocked) return 'mergeBlocked'
    throw error
  }
}
