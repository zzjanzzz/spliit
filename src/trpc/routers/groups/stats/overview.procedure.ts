import {
  getActiveRecurringExpenses,
  getGroup,
  getGroupExpenses,
} from '@/lib/api'
import { getMonthlyCategorySpending } from '@/lib/monthly-spending'
import {
  getRecurringSpending,
  getSpendingByCategory,
  getSpendingByParticipant,
  getSpendingOverTime,
  getSpendingReports,
  getSpendingSummary,
  getTotalActiveUserPaidFor,
  getTotalActiveUserShare,
  getTotalGroupSpending,
} from '@/lib/totals'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { statsInput } from './input'

/**
 * Single data-loader for the whole stats page. Fetches the group's expenses
 * once and derives every stats section from them, so loading the page (and
 * changing the date range) costs one request instead of one per card.
 *
 * Recurring stats are range-independent (they reflect the currently active
 * subscriptions) and come from a separate query.
 */
export const getStatsOverviewProcedure = baseProcedure
  .input(
    statsInput.safeExtend({
      participantId: z.string().optional(),
    }),
  )
  .query(async ({ input: { groupId, participantId, from, to } }) => {
    // getGroupExpenses and getActiveRecurringExpenses both materialize due
    // recurring frames; run them sequentially so the two passes don't race
    // each other (the second is a no-op once the first has materialized).
    const group = await getGroup(groupId)
    if (!group) throw new TRPCError({ code: 'NOT_FOUND' })
    const expenses = await getGroupExpenses(groupId, { from, to })
    const recurringExpenses = await getActiveRecurringExpenses(groupId)

    const participants = group.participants

    return {
      totalGroupSpendings: getTotalGroupSpending(expenses),
      totalParticipantSpendings:
        participantId !== undefined
          ? getTotalActiveUserPaidFor(participantId, expenses)
          : undefined,
      totalParticipantShare:
        participantId !== undefined
          ? getTotalActiveUserShare(participantId, expenses)
          : undefined,
      summary: getSpendingSummary(expenses),
      reports: getSpendingReports(expenses),
      months: getSpendingOverTime(expenses),
      monthlyCategorySpending: getMonthlyCategorySpending(expenses, {
        grouping: 'category',
        from,
        to,
      }),
      participants: getSpendingByParticipant(participants, expenses),
      categories: getSpendingByCategory(expenses),
      recurring: getRecurringSpending(recurringExpenses),
    }
  })
