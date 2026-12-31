import {
  extendSplit,
  parseSplitValue,
  reviewedSplit,
  suggestSplit,
} from './bulk-split'
import { getExpenseShares } from './shares'

const base = {
  id: 'travel',
  amount: 1001,
  splitMode: 'EVENLY' as const,
  paidFor: [
    { participantId: 'b', shares: 100 },
    { participantId: 'a', shares: 100 },
  ],
}

it('keeps existing people, ignores duplicates and skips unchanged expenses', () => {
  expect(extendSplit(base, ['a', 'b'])).toBeNull()
  const rows = extendSplit(base, ['c', 'a', 'c', 'd'])!
  expect(rows.map((row) => row.participantId)).toEqual(['a', 'b', 'c', 'd'])
  expect(reviewedSplit(base, rows, [1, 1, 1, 1])).toBeNull()
  for (const amount of [1001, -1001]) {
    const split = getExpenseShares({
      ...base,
      amount,
      paidFor: reviewedSplit(base, rows)!,
    })
    expect([...split.values()].reduce((a, b) => a + b)).toBe(amount)
    expect(split).toEqual(
      getExpenseShares({ ...base, amount, paidFor: rows.toReversed() }),
    )
  }
})

it.each(['BY_SHARES', 'BY_AMOUNT', 'BY_PERCENTAGE'] as const)(
  'accepts the automatic proposal and rejects invalid values for %s',
  (splitMode) => {
    const total = splitMode === 'BY_PERCENTAGE' ? 10000 : 1000
    const expense = {
      ...base,
      amount: 1000,
      splitMode,
      paidFor: [
        { participantId: 'a', shares: total * 0.8 },
        { participantId: 'b', shares: total * 0.2 },
      ],
    }
    const rows = extendSplit(expense, ['c'])!
    const proposal = suggestSplit(expense, rows)
    const values = proposal.map((row) => row.shares)
    expect(reviewedSplit(expense, rows)).toBeNull()
    expect(reviewedSplit(expense, rows, [1, 2])).toBeNull()
    expect(reviewedSplit(expense, rows, [1, 0, 2])).toBeNull()
    expect(reviewedSplit(expense, rows, [NaN, 1, 2])).toBeNull()
    expect(reviewedSplit(expense, rows, values)).toEqual(proposal)
    if (splitMode === 'BY_SHARES') expect(values).toEqual([800, 200, 100])
    else {
      expect(values.reduce((a, b) => a + b)).toBe(total)
      expect(reviewedSplit(expense, rows, [1, 1, 1])).toBeNull()
      expect(values[0]).toBeGreaterThan(values[1])
    }
  },
)

it('accepts local decimal inputs at the exact group currency precision', () => {
  expect(parseSplitValue('1,025', 3)).toBe(1025)
  expect(parseSplitValue('2.34', 2)).toBe(234)
  expect(parseSplitValue('3', 0)).toBe(3)
  expect(parseSplitValue('3.01', 0)).toBeNaN()
  expect(parseSplitValue('1.234', 2)).toBeNaN()
  expect(parseSplitValue('1e3', 2)).toBeNaN()
})
