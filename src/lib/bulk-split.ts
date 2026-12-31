import {
  getExpenseShares,
  hasInvalidStoredSplit,
  type ShareInput,
} from './shares'

export const GROUP_EXPENSE_WRITES_PER_HOUR = 300

type Split = ShareInput & { id: string }
type Row = Split['paidFor'][number]

// A stable order lets the client send just the confirmed values. The server
// reconstructs the participant set itself from the locked expense and additions.
export function extendSplit(expense: Split, participantIds: string[]) {
  const existing = new Set(expense.paidFor.map((row) => row.participantId))
  const added = [...new Set(participantIds)].filter((id) => !existing.has(id))
  if (!added.length) return null
  return [
    ...expense.paidFor,
    ...added.map((participantId) => ({ participantId, shares: 100 })),
  ].sort((a, b) => (a.participantId < b.participantId ? -1 : 1))
}

export function suggestSplit(expense: Split, rows: Row[]) {
  if (expense.splitMode === 'EVENLY' || expense.splitMode === 'BY_SHARES')
    return rows

  // Give each newcomer the average weight, keeping the old relative weights.
  // This is only a suggestion. The user must review it for each expense.
  const total = expense.splitMode === 'BY_AMOUNT' ? expense.amount : 10_000
  const old = new Map(
    expense.paidFor.map((row) => [row.participantId, row.shares]),
  )
  const average = Math.max(1, Math.round(total / old.size))
  const shares = getExpenseShares({
    ...expense,
    amount: total,
    paidFor: rows.map(({ participantId }) => ({
      participantId,
      shares: old.get(participantId) ?? average,
    })),
  })
  return rows.map(({ participantId }) => ({
    participantId,
    shares: shares.get(participantId)!,
  }))
}

export function reviewedSplit(
  expense: Split,
  rows: Row[],
  reviewedShares?: number[],
) {
  if (expense.splitMode === 'EVENLY') return reviewedShares ? null : rows
  if (!reviewedShares || reviewedShares.length !== rows.length) return null
  const paidFor = rows.map(({ participantId }, i) => ({
    participantId,
    shares: reviewedShares[i],
  }))
  if (
    paidFor.some((row) => row.shares > 2_147_483_647) ||
    hasInvalidStoredSplit({ ...expense, paidFor })
  )
    return null
  return paidFor
}

export function parseSplitValue(value: string, digits: number) {
  const normalized = value.trim().replace(',', '.')
  if (
    !/^\d+(\.\d+)?$/.test(normalized) ||
    (normalized.split('.')[1]?.length ?? 0) > digits
  )
    return NaN
  return Math.round(Number(normalized) * 10 ** digits)
}
