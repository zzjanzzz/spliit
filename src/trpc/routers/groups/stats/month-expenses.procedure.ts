import { getGroupExpenses } from '@/lib/api'
import { getExpensesByMonth } from '@/lib/totals'
import { baseProcedure } from '@/trpc/init'
import { chartMonth, statsInput } from './input'

/**
 * Lists the expenses that make up a single month's spending on the stats page.
 * Loaded on demand when a bar in the "spending over time" card is clicked, so
 * the overview payload stays lean. The date range is applied first so that a
 * partial month (e.g. the current month under a "last 30 days" range) drills
 * down into exactly the expenses that contributed to the bar.
 */
export const getStatsMonthExpensesProcedure = baseProcedure
  .input(
    statsInput.safeExtend({
      month: chartMonth,
      endMonth: chartMonth.optional(),
    }),
  )
  .query(async ({ input: { groupId, month, endMonth, from, to } }) => {
    const expenses = await getGroupExpenses(groupId, { from, to })

    return {
      expenses: getExpensesByMonth(expenses, month, endMonth).map(
        (expense) => ({
          id: expense.id,
          title: expense.title,
          amount: expense.amount,
          expenseDate: expense.expenseDate,
        }),
      ),
    }
  })
