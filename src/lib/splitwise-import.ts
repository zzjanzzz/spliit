import { createHash, createHmac } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { getCurrency } from '@/lib/currency'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import type { SplitwiseImport } from '@/lib/splitwise-csv'

const batchSize = 1000

async function writeBatches<T>(
  records: T[],
  insert: (batch: T[]) => PromiseLike<unknown>,
) {
  for (let offset = 0; offset < records.length; offset += batchSize) {
    await insert(records.slice(offset, offset + batchSize))
  }
}

export function importSplitwiseGroups(
  parsed: SplitwiseImport,
  options: { name: string; csv: string; requestId: string; secret: string },
) {
  // A retried HTTP request reuses the same id, with group links derived from
  // a server secret so possession of the CSV cannot disclose the links.
  const key = createHmac('sha256', options.secret)
    .update(JSON.stringify([options.name, options.requestId]))
    .update(options.csv)
    .digest('hex')
  const groups = parsed.ledgers.map(({ currency }) => {
    const suffix = ` (${currency})`
    return {
      id: createHash('sha256')
        .update(key)
        .update(currency)
        .digest('base64url')
        .slice(0, 21),
      currencyCode: currency,
      currency: getCurrency(currency).symbol,
      name:
        parsed.ledgers.length === 1
          ? options.name
          : options.name.slice(0, 50 - suffix.length).trimEnd() + suffix,
    }
  })
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`
      const existing = await tx.group.findMany({
        where: { id: { in: groups.map(({ id }) => id) } },
        select: { id: true, name: true, currencyCode: true },
      })
      if (existing.length) return existing

      const categories = await tx.category.findMany({
        select: { id: true, name: true },
      })
      const categoryIds = new Map(
        categories.map(({ id, name }) => [name.toLowerCase(), id]),
      )
      const participants: Prisma.ParticipantCreateManyInput[] = []
      const expenses: Prisma.ExpenseCreateManyInput[] = []
      const splits: Prisma.ExpensePaidForCreateManyInput[] = []
      const activities: Prisma.ActivityCreateManyInput[] = []
      const importedAt = Date.now()
      for (const [index, group] of groups.entries()) {
        const participantIds = parsed.participants.map((name) => {
          const id = randomId()
          participants.push({ id, name, groupId: group.id })
          return id
        })
        for (const expense of parsed.ledgers[index].expenses) {
          const id = randomId()
          const category = expense.category
            .toLowerCase()
            .replace(/ - other$/, '')
          const categoryId = expense.payment ? 1 : categoryIds.get(category)
          expenses.push({
            id,
            groupId: group.id,
            title: expense.title,
            expenseDate: new Date(expense.date),
            amount: expense.amount,
            categoryId: categoryId ?? 0,
            notes:
              categoryId === undefined && expense.category
                ? `Splitwise – ${expense.category}`
                : null,
            paidById: participantIds[expense.paidBy],
            splitMode: expense.amount < 0 ? 'BY_SHARES' : 'BY_AMOUNT',
            isReimbursement: expense.payment,
          })
          splits.push(
            ...expense.paidFor.map(({ participant, shares }) => ({
              expenseId: id,
              participantId: participantIds[participant],
              shares,
            })),
          )
          activities.push({
            id: randomId(),
            groupId: group.id,
            expenseId: id,
            time: new Date(importedAt - activities.length),
            activityType: 'CREATE_EXPENSE',
            data: expense.title,
          })
        }
      }
      await tx.group.createMany({ data: groups })
      await writeBatches(participants, (data) =>
        tx.participant.createMany({ data }),
      )
      await writeBatches(expenses, (data) => tx.expense.createMany({ data }))
      await writeBatches(splits, (data) =>
        tx.expensePaidFor.createMany({ data }),
      )
      await writeBatches(activities, (data) => tx.activity.createMany({ data }))
      return groups
    },
    { timeout: 30_000 },
  )
}
