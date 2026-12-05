import { labelReceiptTranscript } from './receipt-ocr'

it('preserves printed thousands separators and currency precision', () => {
  const result = labelReceiptTranscript(
    ['1.234,56', '1,234.56', '2.015'].join('\n'),
  )
  expect([...result.prices.values()]).toEqual([1234560, 1234560, 2015])
})

it('labels negative discount rows separately while keeping deposits and charges', () => {
  const result = labelReceiptTranscript(
    ['Sconto | 0,35-', 'Popust | -0,35', 'Pfand | -1,00', 'Rabatt | 0,15'].join(
      '\n',
    ),
  )

  expect([...result.discounts]).toEqual([
    [1, { name: 'Sconto', amount: -0.35 }],
    [2, { name: 'Popust', amount: -0.35 }],
  ])
  expect(result.text).toContain('Sconto | 0,35- [discount:1]')
  expect(result.text).toContain('Pfand | -1,00 [credit:3]')
  expect(result.text).toContain('Rabatt | 0,15 [price:4]')
})

it('labels transcript amounts on their original rows with signed credits', () => {
  const result = labelReceiptTranscript(
    [
      '482913 20 12,40 B',
      'Bread rolls',
      'Rabatt -0,35',
      '492822 -1 - 2,10 A',
      'Bottle return',
      'Total 9,95',
      'Card 9,95',
    ].join('\n'),
  )

  expect(result.text.split('\n')).toEqual([
    '482913 20 12,40 [price:1] B',
    'Bread rolls',
    'Rabatt -0,35 [discount:2]',
    '492822 -1 - 2,10 [credit:3] A',
    'Bottle return',
    'Total 9,95 [price:4]',
    'Card 9,95 [price:5]',
  ])
  expect([...result.prices.values()]).toEqual([12400, -350, -2100, 9950, 9950])
})

it('keeps a quantity breakdown eligible when its line total is absent', () => {
  const result = labelReceiptTranscript('2 × 1,29\nUnpriced item\nTotal 2,58')
  expect(result.text).toContain('2 × 1,29 [price:1]')
  expect([...result.prices.values()]).toEqual([1290, 2580])
})
