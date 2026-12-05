import { MAX_RECEIPT_AMOUNT } from '@/lib/receipt-split'

// Printed labels used for standalone discounts, independent of store layout.
function isReceiptDiscountLabel(text: string) {
  return /^(?:Rabatt|Nachlass|Discount|Sconto|Sleva|Popust)(?=$|[\s:])/iu.test(
    text,
  )
}

export function labelReceiptTranscript(transcript: string) {
  const prices = new Map<number, number>()
  const discounts = new Map<number, { name: string; amount: number }>()
  const rows = transcript.split(/\r?\n/)
  const nonempty = rows.flatMap((row, index) => (row.trim() ? [index] : []))
  const unitPriceRows = new Set<number>()
  for (const [index, rowIndex] of nonempty.entries()) {
    const breakdown = /^\s*(\d+)\s*[x×*]\s*(\S+)\s*$/iu.exec(rows[rowIndex])
    if (!breakdown) continue
    const quantity = Number(breakdown[1])
    const unitPrice = parsePrintedPrice(breakdown[2])
    if (quantity < 2 || !unitPrice || unitPrice < 0) continue

    // Keep an amount eligible if the adjacent rows provide no matching line total.
    const extended = quantity * unitPrice
    if (
      [nonempty[index - 1], nonempty[index + 1]].some(
        (neighbor) => lastPrintedPrice(rows[neighbor] ?? '') === extended,
      )
    ) {
      unitPriceRows.add(rowIndex)
    }
  }
  const labeled = rows.map((text, rowIndex) => {
    if (unitPriceRows.has(rowIndex)) return `${text} [unit price]`
    const line = Array.from(
      text.matchAll(/([^\S\r\n]*)([^\s|]+|\|)/g),
      ([, separator, text]) => ({ text, separator }),
    )
    const priceHits: { id: number; index: number; price: number }[] = []
    const row = line
      .map(({ text, separator }, index) => {
        const previous = line[index - 1]
        const precededBySign = previous?.text === '-' || previous?.text === '−'
        const signed = precededBySign ? '-' + text.replace(/^[-−]/, '') : text
        const price = parsePrintedPrice(signed)
        if (price === null) return separator + text

        const id = prices.size + 1
        prices.set(id, price)
        priceHits.push({ id, index, price })
        return `${separator}${text} [${price < 0 ? 'credit' : 'price'}:${id}]`
      })
      .join('')

    const hit = priceHits[0]
    if (priceHits.length !== 1 || hit.price >= 0) return row
    const name = line
      .slice(0, hit.index)
      .filter(({ text }) => text !== '|')
      .map(({ text }) => text)
      .join(' ')
      .replace(/\s*[-−]$/, '')
    if (!isReceiptDiscountLabel(name) || name.length > 200) return row
    discounts.set(hit.id, { name, amount: hit.price / 1000 })
    return row.replace(`[credit:${hit.id}]`, `[discount:${hit.id}]`)
  })

  return { text: labeled.join('\n'), prices, discounts }
}

function lastPrintedPrice(row: string) {
  const tokens = row.trim().split(/[\s|]+/)
  const index = tokens.findLastIndex(
    (token) => parsePrintedPrice(token) !== null,
  )
  if (index < 0) return null
  const separatedSign = tokens[index - 1] === '-' || tokens[index - 1] === '−'
  return parsePrintedPrice(separatedSign ? '-' + tokens[index] : tokens[index])
}

// Require a printed decimal separator to help distinguish money from quantities
// and product codes. Keep thousandths as integers for exact total validation.
function parsePrintedPrice(token: string) {
  const match = /^([-−]?)(\d+(?:[.,]\d{3})*)([.,])(\d{2,3})([-−]?)$/.exec(token)
  if (!match) return null

  const [, sign, whole, separator, fraction, trailingSign] = match
  if (whole.includes(separator) || (sign && trailingSign)) return null

  const value =
    Number(whole.replace(/[.,]/g, '')) * 1000 + Number(fraction.padEnd(3, '0'))
  if (value > MAX_RECEIPT_AMOUNT * 1000) return null
  return sign || trailingSign ? -value : value
}
