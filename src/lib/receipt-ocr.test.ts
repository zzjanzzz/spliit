import { layoutReceiptText } from './receipt-ocr'

function word(text: string, x: number, y: number) {
  return [5, 1, 1, 1, 1, 1, x, y, 35, 18, 98, text].join('\t')
}

it('reconstructs separated price columns and preserves deposits and discounts', () => {
  const tsv = [
    word('4910000', 20, 10),
    word('40', 140, 11),
    word('14,80', 230, 12),
    word('Bread', 20, 32),
    word('Deposit', 20, 52),
    word('-', 211, 52),
    word('1,50', 230, 53),
    word('Total', 20, 75),
    word('13,30', 230, 76),
  ]
    .reverse()
    .join('\n')

  const result = layoutReceiptText(tsv)
  expect(result.text).toBe(
    [
      '4910000 | 40 | 14,80 [price:1]',
      'Bread',
      'Deposit | - 1,50 [credit:2]',
      'Total | 13,30 [price:3]',
    ].join('\n'),
  )
  expect([...result.prices.values()]).toEqual([14800, -1500, 13300])
})

it('preserves printed thousands separators and currency precision', () => {
  const result = layoutReceiptText(
    [
      word('1.234,56', 20, 10),
      word('1,234.56', 20, 30),
      word('2.015', 20, 50),
    ].join('\n'),
  )
  expect([...result.prices.values()]).toEqual([1234560, 1234560, 2015])
})

it('labels negative discount rows separately while keeping deposits and charges', () => {
  const result = layoutReceiptText(
    [
      word('Sconto', 20, 10),
      word('0,35-', 230, 10),
      word('Popust', 20, 32),
      word('-0,35', 230, 32),
      word('Pfand', 20, 54),
      word('-1,00', 230, 54),
      word('Rabatt', 20, 76),
      word('0,15', 230, 76),
    ].join('\n'),
  )

  expect([...result.discounts]).toEqual([
    [1, { name: 'Sconto', amount: -0.35 }],
    [2, { name: 'Popust', amount: -0.35 }],
  ])
  expect(result.text).toContain('Sconto | 0,35- [discount:1]')
  expect(result.text).toContain('Pfand | -1,00 [credit:3]')
  expect(result.text).toContain('Rabatt | 0,15 [price:4]')
})
