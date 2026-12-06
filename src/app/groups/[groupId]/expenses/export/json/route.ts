import { availableGroupWhere } from '@/lib/group-availability'
import {
  checkGroupExport,
  exportTooLarge,
  MAX_EXPORT_ACTIVITIES,
  MAX_EXPORT_EXPENSES,
  MAX_EXPORT_PARTICIPANTS,
} from '@/lib/group-export'
import { prisma } from '@/lib/prisma'
import { create as contentDisposition } from 'content-disposition'
import { NextResponse } from 'next/server'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const { groupId } = await params
  const rejection = await checkGroupExport(groupId)
  if (rejection) return rejection
  const group = await prisma.group.findFirst({
    where: { id: groupId, ...availableGroupWhere() },
    select: {
      id: true,
      name: true,
      information: true,
      currency: true,
      currencyCode: true,
      expenses: {
        where: { trashedAt: null },
        take: MAX_EXPORT_EXPENSES + 1,
        select: {
          id: true,
          createdAt: true,
          expenseDate: true,
          title: true,
          category: { select: { grouping: true, name: true } },
          amount: true,
          originalAmount: true,
          originalCurrency: true,
          conversionRate: true,
          paidById: true,
          paidFor: {
            take: MAX_EXPORT_PARTICIPANTS + 1,
            select: { participantId: true, shares: true },
          },
          isReimbursement: true,
          splitMode: true,
          recurrenceRule: true,
          notes: true,
        },
        orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }],
      },
      participants: {
        take: MAX_EXPORT_PARTICIPANTS + 1,
        select: { id: true, name: true },
      },
      activities: {
        take: MAX_EXPORT_ACTIVITIES + 1,
        select: {
          id: true,
          time: true,
          activityType: true,
          changes: true,
          participantId: true,
          expenseId: true,
          data: true,
        },
        orderBy: { time: 'asc' },
      },
    },
  })
  if (!group)
    return NextResponse.json({ error: 'Invalid group ID' }, { status: 404 })

  if (
    group.expenses.length > MAX_EXPORT_EXPENSES ||
    group.participants.length > MAX_EXPORT_PARTICIPANTS ||
    group.expenses.some(
      ({ paidFor }) => paidFor.length > MAX_EXPORT_PARTICIPANTS,
    ) ||
    group.activities.length > MAX_EXPORT_ACTIVITIES
  )
    return exportTooLarge()

  const date = new Date().toISOString().split('T')[0]
  const filename = `Spliit Export - ${date}`
  return NextResponse.json(group, {
    headers: {
      'Cache-Control': 'private, no-store',
      'content-type': 'application/json',
      'content-disposition': contentDisposition(`${filename}.json`),
    },
  })
}
