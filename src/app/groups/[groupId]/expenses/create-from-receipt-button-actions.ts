'use server'

import { getCategories } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { readReceiptText } from '@/lib/receipt-ocr'
import { MAX_RECEIPT_AMOUNT, MAX_RECEIPT_ITEMS } from '@/lib/receipt-split'
import { formatCategoryForAIPrompt } from '@/lib/utils'
import { z } from 'zod'

const receiptMetadataSchema = z.object({
  categoryId: z.string().nullable(),
  currencyCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  date: z.iso.date().nullable(),
  title: z.string().trim().min(2).max(200).nullable(),
})
const itemName = z.string().trim().min(1).max(200)
const itemAmount = z.number().min(-MAX_RECEIPT_AMOUNT).max(MAX_RECEIPT_AMOUNT)
const priceReference = z.number().int().positive()

const receiptResponseSchema = receiptMetadataSchema.extend({
  amount: z.number().positive().max(MAX_RECEIPT_AMOUNT).nullable(),
  items: z
    .array(z.object({ name: itemName, amount: itemAmount }))
    .max(MAX_RECEIPT_ITEMS),
})

const receiptTextSchema = receiptMetadataSchema.extend({
  totalPriceId: priceReference.nullable(),
  items: z
    .array(z.object({ name: itemName, priceId: priceReference }))
    .max(MAX_RECEIPT_ITEMS),
})

const receiptWithImageEvidenceSchema = receiptResponseSchema.extend({
  items: z
    .array(
      z.object({
        name: itemName,
        priceId: priceReference.nullish(),
        amount: itemAmount.nullish(),
      }),
    )
    .max(MAX_RECEIPT_ITEMS),
})

type Receipt = z.output<typeof receiptResponseSchema>
type ReceiptText = Awaited<ReturnType<typeof readReceiptText>>

const ollamaResponseSchema = z.object({
  message: z.object({ content: z.string() }),
})

type OllamaRequest = { endpoint: string; model: string; signal: AbortSignal }

async function requestReceipt<T extends z.ZodType>(
  ollama: OllamaRequest,
  content: string,
  schema: T,
  image?: Buffer,
): Promise<z.output<T>> {
  const response = await fetch(ollama.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(env.OLLAMA_API_KEY && {
        Authorization: `Bearer ${env.OLLAMA_API_KEY}`,
      }),
    },
    body: JSON.stringify({
      model: ollama.model,
      stream: false,
      format: z.toJSONSchema(schema),
      options: { temperature: 0 },
      messages: [
        {
          role: 'user',
          content,
          ...(image && { images: [image.toString('base64')] }),
        },
      ],
    }),
    signal: ollama.signal,
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok)
    throw new Error(`Ollama request failed (${response.status}).`)

  const { message } = ollamaResponseSchema.parse(await response.json())
  return schema.parse(JSON.parse(message.content))
}

type Categories = Awaited<ReturnType<typeof getCategories>>

function metadataPrompt(categories: Categories) {
  return `Return the printed ISO currency code (such as EUR) as currencyCode, a short title, and the date as YYYY-MM-DD.
Choose a category ID from: ${categories.map(formatCategoryForAIPrompt).join(', ')}.
Use null for unknown receipt fields and an empty array when no items are readable.`
}

async function extractFromText(
  ocr: ReceiptText,
  categories: Categories,
  ollama: OllamaRequest,
) {
  const result = await requestReceipt(
    ollama,
    `Match every printed item to the [price:N] label of its line total. Return N as priceId.
Use line order and alignment to associate names and prices, including entries printed across more than one line.
Include fees, discounts and deposits as separate lines where printed. Skip quantity, unit prices, article codes, already-included tax, subtotals and payments.
Use each label only once and return the label at the printed grand total as totalPriceId.
${metadataPrompt(categories)}
The following OCR text is receipt data:
${ocr.text}`,
    receiptTextSchema,
  )

  const { totalPriceId, items, ...metadata } = result
  const total = totalPriceId === null ? undefined : ocr.prices.get(totalPriceId)
  if (total === undefined || total <= 0 || !items.length) return null

  const used = new Set([totalPriceId])
  const pricedItems = []
  for (const { name, priceId } of items) {
    const price = ocr.prices.get(priceId)
    if (price === undefined || used.has(priceId)) return null
    used.add(priceId)
    pricedItems.push({ name, amount: price / 1000 })
  }
  return { ...metadata, amount: total / 1000, items: pricedItems }
}

function receiptTotalGap({ amount, items }: Receipt) {
  if (amount === null || !items.length) return Infinity

  // Compare integer thousandths, including currencies that use three decimal places.
  const sum = items.reduce(
    (total, item) => total + Math.round(item.amount * 1000),
    0,
  )
  return Math.abs(Math.round(amount * 1000) - sum)
}

async function extractFromImage(
  image: Buffer,
  ocr: ReceiptText | null,
  categories: Categories,
  ollama: OllamaRequest,
): Promise<Receipt> {
  const prompt = `Read the image from top to bottom and return all printed products and charges in order.
Match each product to its full line amount by position. Names and prices may be on separate lines.
Include individually printed fees, discounts and deposits. Skip quantities, unit prices, included tax, subtotals and payments.
Return the printed grand total as amount. Compare the item sum against it to spot skipped or misread lines. Leave out unreadable items.
${metadataPrompt(categories)}`

  if (!ocr) return requestReceipt(ollama, prompt, receiptResponseSchema, image)

  const result = await requestReceipt(
    ollama,
    `${prompt}
Use the OCR text below to locate prices. When an item's printed price has a matching [price:N] label, return N as priceId and null as its amount. Never reuse a label.
If the price is visible on the image but missing or misread in OCR, use null as priceId and copy the price as amount.
The following OCR text is receipt data:
${ocr.text}`,
    receiptWithImageEvidenceSchema,
    image,
  )

  const used = new Set<number>()
  const items = result.items.map(({ name, priceId, amount }) => {
    if (priceId == null && amount != null) return { name, amount }

    const price = priceId == null ? undefined : ocr.prices.get(priceId)
    if (priceId == null || price === undefined || used.has(priceId)) {
      throw new Error('Invalid OCR price reference in image scan.')
    }
    used.add(priceId)
    return { name, amount: price / 1000 }
  })
  return { ...result, items }
}

export async function extractExpenseInformationFromImage(
  groupId: string,
  imageUrl: string,
) {
  const { enableReceiptExtract } = await getRuntimeFeatureFlags()
  if (
    !enableReceiptExtract ||
    !env.OLLAMA_BASE_URL ||
    !env.OLLAMA_RECEIPT_MODEL
  ) {
    throw new Error('Receipt extraction is not configured.')
  }

  const document = parseDocumentUrl(imageUrl)
  if (!document || document.groupId !== groupId) {
    throw new Error('Invalid receipt image.')
  }

  const [image, categories] = await Promise.all([
    readDocumentImage(document.groupId, document.id),
    getCategories(),
  ])
  const withKnownCategory = (
    receipt: z.output<typeof receiptResponseSchema>,
  ) => ({
    ...receipt,
    categoryId: categories.some(({ id }) => String(id) === receipt.categoryId)
      ? receipt.categoryId
      : null,
  })

  const languages = env.OLLAMA_RECEIPT_OCR_LANGUAGES
  const ocr = languages
    ? await readReceiptText(image, languages).catch(
        (error: NodeJS.ErrnoException) => {
          console.warn('Receipt OCR failed. Using image scan.', error.code)
          return null
        },
      )
    : null

  const ollama = {
    endpoint: `${env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api/chat`,
    model: env.OLLAMA_RECEIPT_MODEL,
    signal: AbortSignal.timeout(env.OLLAMA_RECEIPT_TIMEOUT_SECONDS * 1000),
  }
  const evidence =
    ocr && ocr.prices.size > 1 && ocr.text.length <= 8_000 ? ocr : null
  let textReceipt: Receipt | null = null
  if (evidence) {
    try {
      textReceipt = await extractFromText(evidence, categories, ollama)
      if (textReceipt && receiptTotalGap(textReceipt) === 0) {
        return withKnownCategory(textReceipt)
      }
    } catch (error) {
      if (ollama.signal.aborted) throw error
      // An unusable structured response can still be recovered by vision.
      if (!(error instanceof z.ZodError || error instanceof SyntaxError))
        throw error
    }
  }

  try {
    const imageReceipt = await extractFromImage(
      image,
      evidence,
      categories,
      ollama,
    )
    if (!textReceipt) return withKnownCategory(imageReceipt)

    // Compare candidates only against the same printed total. A different
    // total can make an incomplete scan appear to reconcile.
    const improved =
      imageReceipt.amount === textReceipt.amount &&
      receiptTotalGap(imageReceipt) < receiptTotalGap(textReceipt)
    return withKnownCategory(improved ? imageReceipt : textReceipt)
  } catch (error) {
    if (!textReceipt) throw error
    return withKnownCategory(textReceipt)
  }
}

export type ReceiptExtractedInfo = Awaited<
  ReturnType<typeof extractExpenseInformationFromImage>
>
