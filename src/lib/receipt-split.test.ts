import { parseReceiptShares, splitReceiptItems } from './receipt-split'

describe('receipt item assignments', () => {
  it('adds personal charges, shared items and discounts without losing cents', () => {
    const splits = splitReceiptItems([
      { amount: 500, participants: ['alice'] },
      { amount: 299, participants: ['bob', 'alice'] },
      { amount: -25, participants: ['bob'] },
    ])
    expect(Array.from(splits)).toEqual([
      ['alice', 650],
      ['bob', 124],
    ])
    expect(
      parseReceiptShares(['alice:650', 'bob:124'], ['alice', 'bob'], 774),
    ).toEqual(splits)
  })

  it.each([
    ['alice:500', 'mallory:274'],
    ['alice:500', 'alice:274'],
    ['alice:500', 'bob:0'],
    ['alice:500', 'bob:273'],
    ['alice:500', 'bob:274.1'],
  ])('rejects invalid expense-form allocations', (...entries) => {
    expect(parseReceiptShares(entries, ['alice', 'bob'], 774)).toBeNull()
  })

  it('splits weighted charges and discounts in minor units regardless of selection order', () => {
    const participants = ['charlie', 'alice', 'bob']
    const weights = { alice: 2 }
    expect(
      Array.from(
        splitReceiptItems([
          { amount: 1001, participants, weights },
          { amount: -101, participants: [...participants].reverse(), weights },
        ]),
      ),
    ).toEqual([
      ['alice', 450],
      ['bob', 225],
      ['charlie', 225],
    ])
  })
})
