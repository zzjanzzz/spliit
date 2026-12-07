import {
  mergeExpenseAllocation,
  mergeReceiptItems,
} from './merge-participant-allocations'
import { getReceiptAllocation, receiptItemsSchema } from './receipt-items'
import { splitReceiptItems } from './receipt-split'
import { getExpenseShares } from './shares'

const merge = { sourceId: 'aaa', keepId: 'zzz' }

it.each([10001, -10001])(
  'preserves every cent when merging an uneven allocation of %i',
  (amount) => {
    const expense = {
      id: 'existing-expense',
      amount,
      splitMode: 'EVENLY' as const,
      paidFor: ['aaa', 'middle', 'zzz'].map((participantId) => ({
        participantId,
        shares: 100,
      })),
    }
    const original = getExpenseShares(expense)
    const merged = mergeExpenseAllocation(expense, merge)
    expect(merged).not.toBeNull()
    expect(getExpenseShares({ ...expense, ...merged! })).toEqual(
      new Map([
        ['middle', original.get('middle')],
        ['zzz', original.get('aaa')! + original.get('zzz')!],
      ]),
    )
  },
)

it('preserves exact shares on a receipt when the participant change would move a rounding cent', () => {
  const items = mergeReceiptItems(
    [
      { name: 'Product', amount: 125, participants: ['aaa', 'middle'] },
      { name: 'Discount', amount: -1, participants: ['aaa', 'middle'] },
    ],
    merge,
  )
  expect(receiptItemsSchema.safeParse(items).success).toBe(true)
  expect(items[0].fixedShares).toEqual({ zzz: 63, middle: 62 })
  expect(items[1].fixedShares).toEqual({ zzz: 0, middle: -1 })
  expect(getReceiptAllocation(items, ['middle', 'zzz'])).toEqual({
    amount: 124,
    paidFor: [
      { participant: 'zzz', shares: 63 },
      { participant: 'middle', shares: 61 },
    ],
  })
})

it('keeps the assigned amount when combining receipt weights at their limit', () => {
  const items = mergeReceiptItems(
    [
      {
        name: 'Product',
        amount: 1002,
        participants: ['aaa', 'zzz', 'middle'],
        weights: { aaa: 999, zzz: 999 },
      },
    ],
    merge,
  )
  expect(receiptItemsSchema.safeParse(items).success).toBe(true)
  expect(splitReceiptItems(items)).toEqual(
    new Map([
      ['zzz', 1002],
      ['middle', 0],
    ]),
  )
})
