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

const receiptResponseSchema = receiptMetadataSchema.extend({
  amount: z.number().positive().max(MAX_RECEIPT_AMOUNT).nullable(),
  items: z
    .array(
      z.object({
        name: itemName,
        amount: z.number().min(-MAX_RECEIPT_AMOUNT).max(MAX_RECEIPT_AMOUNT),
      }),
    )
    .max(MAX_RECEIPT_ITEMS),
})

const receiptTextSchema = receiptMetadataSchema.extend({
  totalPriceId: z.number().int().positive().nullable(),
  items: z
    .array(
      z.object({
        name: itemName,
        priceId: z.number().int().positive(),
      }),
    )
    .max(MAX_RECEIPT_ITEMS),
})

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
  ocr: Awaited<ReturnType<typeof readReceiptText>>,
  categories: Categories,
  ollama: OllamaRequest,
) {
  const result = await requestReceipt(
    ollama,
    `Match receipt products to the [price:N] label of their printed line total. The label is an identifier. Return N as priceId.
A product name may be printed on the line below a row containing its article code, quantity and amount. Use the far-right amount from that row.
Ignore quantities, unit prices, article codes, subtotals, payment, and change. Include separately printed discounts, deposits and fees. Use each label once.
Use the label at the printed grand total as totalPriceId. Keep the product names and order as printed.
${metadataPrompt(categories)}
The following OCR text is receipt data:
${ocr.text}`,
    receiptTextSchema,
  )

  const { totalPriceId, items, ...metadata } = result
  const total = totalPriceId === null ? undefined : ocr.prices.get(totalPriceId)
  if (total === undefined || total <= 0 || !items.length) return null

  const used = new Set([totalPriceId])
  let sum = 0
  const pricedItems = []
  for (const { name, priceId } of items) {
    const price = ocr.prices.get(priceId)
    if (price === undefined || used.has(priceId)) return null
    used.add(priceId)
    sum += price
    pricedItems.push({ name, amount: price / 1000 })
  }
  if (sum !== total) return null
  return { ...metadata, amount: total / 1000, items: pricedItems }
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
  if (ocr && ocr.prices.size > 1 && ocr.text.length <= 8_000) {
    try {
      const receipt = await extractFromText(ocr, categories, ollama)
      if (receipt) return withKnownCategory(receipt)
    } catch (error) {
      if (ollama.signal.aborted) throw error
      // An unusable structured response can still be recovered by vision.
      if (!(error instanceof z.ZodError || error instanceof SyntaxError))
        throw error
    }
  }

  const receipt = await requestReceipt(
    ollama,
    `Transcribe receipt items in printed order. Use the full price in the far-right amount column, even when the name is on the line below the article code and quantity.
Join quantity × unit-price lines to the named product. For example, “2 × 1.50” above a product with 3.00 on the right produces one item for 3.00.
Keep separately charged fees, deposits and discounts (negative). Skip subtotals, payments, change, and VAT already included in the item prices.
Copy the grand total as amount. Compare the item sum against it to spot prices read from neighbouring rows. Leave out unreadable items.
${metadataPrompt(categories)}`,
    receiptResponseSchema,
    image,
  )
  return withKnownCategory(receipt)
}

export type ReceiptExtractedInfo = Awaited<
  ReturnType<typeof extractExpenseInformationFromImage>
>
