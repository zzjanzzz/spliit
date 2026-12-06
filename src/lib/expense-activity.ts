import { ActivityType, type Prisma } from '@/generated/prisma/client'
import { randomId } from '@/lib/random'

export const expenseChangeFields = [
  'title',
  'notes',
  'date',
  'amount',
  'originalAmount',
  'originalCurrency',
  'exchangeRate',
  'category',
  'payer',
  'splitMode',
  'shares',
  'recurrenceRule',
  'recurrenceSchedule',
  'reimbursement',
  'documents',
  'receiptItems',
] as const

type Field = (typeof expenseChangeFields)[number]
type Snapshot = Record<Field, Prisma.JsonValue>
export type ExpenseChange = {
  field: Field
  before: Prisma.JsonValue
  after: Prisma.JsonValue
}

export async function readExpenseChangesSnapshot(
  tx: Prisma.TransactionClient,
  groupId: string,
  expenseId: string,
) {
  const [row] = await tx.$queryRaw<{ snapshot: Snapshot }[]>`
    SELECT jsonb_build_object(
      'title', e.title, 'notes', e.notes, 'date', e."expenseDate"::text,
      'amount', e.amount,
      'originalAmount', CASE WHEN e."originalAmount" IS NOT NULL
        THEN jsonb_build_object('amount', e."originalAmount", 'currency', e."originalCurrency") END,
      'originalCurrency', e."originalCurrency", 'exchangeRate', trim_scale(e."conversionRate")::text,
      'category', jsonb_build_object('id', e."categoryId", 'name', c.name),
      'payer', jsonb_build_object('id', e."paidById", 'name', p.name),
      'splitMode', e."splitMode", 'recurrenceRule', e."recurrenceRule",
      'recurrenceSchedule', (SELECT jsonb_build_object('date', l."nextExpenseDate"::date::text, 'anchorDay', l."anchorDay")
        FROM "RecurringExpenseLink" l WHERE l."currentFrameExpenseId" = e.id),
      'reimbursement', e."isReimbursement",
      'shares', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', member.id, 'name', member.name, 'shares', split.shares) ORDER BY member.id)
        FROM "ExpensePaidFor" split JOIN "Participant" member ON member.id = split."participantId"
        WHERE split."expenseId" = e.id), '[]'::jsonb),
      'documents', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'width', d.width, 'height', d.height) ORDER BY d.id)
        FROM "ExpenseDocument" d WHERE d."expenseId" = e.id), '[]'::jsonb),
      'receiptItems', COALESCE((SELECT r.items FROM "ExpenseReceipt" r WHERE r."expenseId" = e.id), '[]'::jsonb)
    ) AS snapshot
    FROM "Expense" e LEFT JOIN "Category" c ON c.id = e."categoryId"
    JOIN "Participant" p ON p.id = e."paidById"
    WHERE e.id = ${expenseId} AND e."groupId" = ${groupId}
  `
  return row.snapshot
}

export async function logExpenseChanges(
  tx: Prisma.TransactionClient,
  {
    groupId,
    expenseId,
    participantId,
    title,
    before,
  }: {
    groupId: string
    expenseId: string
    participantId?: string
    title: string
    before: Snapshot
  },
) {
  const after = await readExpenseChangesSnapshot(tx, groupId, expenseId)
  const changes = expenseChangeFields
    .filter(
      (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
    )
    .map((field) => ({ field, before: before[field], after: after[field] }))
  if (!changes.length) return
  await tx.activity.create({
    data: {
      id: randomId(),
      groupId,
      expenseId,
      participantId,
      activityType: ActivityType.UPDATE_EXPENSE,
      data: title,
      changes,
    },
  })
}
