import { execFile } from 'node:child_process'
import { MAX_RECEIPT_AMOUNT } from '@/lib/receipt-split'
import sharp from 'sharp'

type Word = {
  x: number
  width: number
  center: number
  height: number
  text: string
}

// Printed labels used for standalone discounts, independent of store layout.
export function isReceiptDiscountLabel(text: string) {
  return /^(?:Rabatt|Nachlass|Discount|Sconto|Sleva|Popust)(?=$|[\s:])/iu.test(
    text,
  )
}

export async function readReceiptText(image: Buffer, languages: string) {
  const input = await sharp(image).greyscale().normalize().png().toBuffer()
  const tsv = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      'tesseract',
      ['stdin', 'stdout', '-l', languages, '--psm', '11', 'tsv'],
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error)
        else resolve(stdout)
      },
    )
    child.stdin?.on('error', reject)
    child.stdin?.end(input)
  })

  return layoutReceiptText(tsv)
}

export function layoutReceiptText(tsv: string) {
  const words: Word[] = []
  for (const row of tsv.split(/\r?\n/)) {
    const fields = row.split('\t')
    const text = fields[11]?.trim()
    if (fields[0] !== '5' || !text) continue

    const [x, y, width, height] = fields.slice(6, 10).map(Number)
    if (
      ![x, y, width, height].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0
    )
      continue
    words.push({ x, width, center: y + height / 2, height, text })
  }

  // Group by vertical position because OCR may put the price column in a
  // separate block from the words on its row.
  const lines: Word[][] = []
  for (const word of words.sort((a, b) => a.center - b.center || a.x - b.x)) {
    const last = lines.at(-1)
    if (
      last &&
      word.center - last[0].center <= Math.min(last[0].height, word.height) / 2
    ) {
      last.push(word)
    } else {
      lines.push([word])
    }
  }

  const prices = new Map<number, number>()
  const discounts = new Map<number, { name: string; amount: number }>()
  const rows = lines.map((line) => {
    const sorted = line.sort((a, b) => a.x - b.x)
    const priceHits: { id: number; index: number; price: number }[] = []
    const row = sorted
      .map(({ text, x, height }, index) => {
        const previous = sorted[index - 1]
        const precededBySign = previous?.text === '-' || previous?.text === '−'
        const signed = precededBySign ? '-' + text.replace(/^[-−]/, '') : text
        const separator = !previous
          ? ''
          : !precededBySign &&
              x - (previous.x + previous.width) >
                1.5 * Math.max(height, previous.height)
            ? ' | '
            : ' '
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
    const name = sorted
      .slice(0, hit.index)
      .map(({ text }) => text)
      .join(' ')
      .replace(/\s*[-−]$/, '')
    if (!isReceiptDiscountLabel(name) || name.length > 200) return row
    discounts.set(hit.id, { name, amount: hit.price / 1000 })
    return row.replace(`[credit:${hit.id}]`, `[discount:${hit.id}]`)
  })

  return { text: rows.join('\n'), prices, discounts }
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
