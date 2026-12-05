import {
  getReceiptAllocation,
  matchesReceiptAllocation,
  receiptItemsSchema,
} from './receipt-items'

const items = [
  { name: 'Coffee', amount: 305, participants: ['alice', 'bob'] },
  { name: 'Discount', amount: -25, participants: ['alice'] },
]

it('validates signed receipt rows and checks expense shares in minor units', () => {
  const validated = receiptItemsSchema.parse(items)
  const allocation = getReceiptAllocation(validated, ['alice', 'bob'])
  expect(allocation).toEqual({
    amount: 280,
    paidFor: [
      { participant: 'alice', shares: 128 },
      { participant: 'bob', shares: 152 },
    ],
  })
  expect(
    matchesReceiptAllocation(allocation!, {
      ...allocation!,
      splitMode: 'BY_AMOUNT',
    }),
  ).toBe(true)
  expect(
    matchesReceiptAllocation(allocation!, {
      splitMode: 'BY_AMOUNT',
      amount: 280,
      paidFor: [
        { participant: 'alice', shares: 152 },
        { participant: 'bob', shares: 128 },
      ],
    }),
  ).toBe(false)
})

it('rejects unknown participants and discounts that make an individual share negative', () => {
  expect(getReceiptAllocation(items, ['alice'])).toBeNull()
  expect(
    getReceiptAllocation(
      [{ name: 'Coffee', amount: 305, participants: ['bob'] }, items[1]],
      ['alice', 'bob'],
    ),
  ).toBeNull()
})

it('rejects duplicated participants and fractional minor units', () => {
  expect(
    receiptItemsSchema.safeParse([
      { ...items[0], participants: ['alice', 'alice'] },
    ]).success,
  ).toBe(false)
  expect(
    receiptItemsSchema.safeParse([{ ...items[0], amount: 12.5 }]).success,
  ).toBe(false)
})

it('retains explicit weights in the stored draft format and uses them for expense shares', () => {
  const parsed = receiptItemsSchema.parse([
    { ...items[0], amount: 1200, weights: { alice: 2 } },
    items[1],
  ])
  expect(parsed[0].weights).toEqual({ alice: 2 })
  expect(getReceiptAllocation(parsed, ['alice', 'bob'])).toEqual({
    amount: 1175,
    paidFor: [
      { participant: 'alice', shares: 775 },
      { participant: 'bob', shares: 400 },
    ],
  })
})

it.each([{ charlie: 2 }, { alice: 0 }, { alice: 1.5 }, { alice: 1_000 }])(
  'rejects invalid receipt weights (%j)',
  (weights) => {
    expect(
      receiptItemsSchema.safeParse([{ ...items[0], weights }]).success,
    ).toBe(false)
  },
)
