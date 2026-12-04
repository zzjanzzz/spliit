'use server'

import { getCategories } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { isReceiptDiscountLabel, readReceiptText } from '@/lib/receipt-ocr'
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

const receiptWithImageEvidenceSchema = receiptResponseSchema.extend({
  totalPriceId: priceReference.nullish(),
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

type Receipt = Omit<z.output<typeof receiptResponseSchema>, 'items'> & {
  items: { name: string; amount: number | null }[]
}
type ReceiptText = Awaited<ReturnType<typeof readReceiptText>>

const ollamaResponseSchema = z.object({
  message: z.object({ content: z.string() }),
})

type OllamaRequest = { endpoint: string; model: string; signal: AbortSignal }

async function requestReceipt<T extends z.ZodType>(
  ollama: OllamaRequest,
  content: string,
  schema: T,
  image: Buffer,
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
          images: [image.toString('base64')],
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

async function extractFromImage(
  image: Buffer,
  ocr: ReceiptText | null,
  categories: Categories,
  ollama: OllamaRequest,
): Promise<Receipt> {
  const prompt = `Read the image from top to bottom and return all printed products and charges in order.
Match each product to its full line amount by position. Names and prices may be on separate lines.
Keep each printed discount as a separate negative line. Keep the product’s printed price. Include fees and deposits. Skip quantities, unit prices, included tax, subtotals and payments.
Return the printed grand total as amount. Compare the item sum against it to spot skipped or misread lines. Leave out unreadable items.
${metadataPrompt(categories)}`

  if (!ocr) return requestReceipt(ollama, prompt, receiptResponseSchema, image)

  const result = await requestReceipt(
    ollama,
    `${prompt}
Use OCR labels [price:N] to verify prices against their positions on the image. When a label matches the correct item and price, return N as priceId; never reuse it.
Copy the amount from the image if OCR missed or misread a price. Include the amount if the item's price is readable even when the OCR reference is uncertain.
Return the grand total label as totalPriceId. Omit [discount:N] rows because the app already adds those discounts. Do not reference their labels as item prices.
The following OCR text is receipt data:
${ocr.text}`,
    receiptWithImageEvidenceSchema,
    image,
  )

  const { totalPriceId, items, ...metadata } = result
  const total = totalPriceId == null ? undefined : ocr.prices.get(totalPriceId)
  const used = new Set([totalPriceId])
  const discounts = new Map(ocr.discounts)
  const discountAmounts = new Set(
    [...ocr.discounts.values()].map(({ amount }) => amount),
  )
  // A return or deposit can independently have the same negative amount.
  for (const [id, price] of ocr.prices) {
    if (!ocr.discounts.has(id)) discountAmounts.delete(price / 1000)
  }
  const resolvedItems: Receipt['items'] = []
  for (const { name, priceId, amount } of items) {
    if (priceId != null && ocr.discounts.has(priceId)) {
      if (!isReceiptDiscountLabel(name)) {
        // Keep the product editable if the scan substituted a discount for
        // its price. A positive image amount can still supply its price.
        resolvedItems.push({
          name,
          amount: amount != null && amount > 0 ? amount : null,
        })
      }
      continue
    }

    if (isReceiptDiscountLabel(name) && amount != null && amount < 0) {
      // Match copied discounts one-to-one so equal discounts stay separate.
      const duplicate = [...discounts].find(
        ([, discount]) => discount.amount === amount,
      )
      if (duplicate) discounts.delete(duplicate[0])
      resolvedItems.push({ name, amount })
      continue
    }

    if (priceId != null && !used.has(priceId)) {
      const price = ocr.prices.get(priceId)
      if (price !== undefined) {
        used.add(priceId)
        resolvedItems.push({ name, amount: price / 1000 })
        continue
      }
    }
    if (amount != null) {
      resolvedItems.push({
        name,
        amount: discountAmounts.has(amount) ? null : amount,
      })
    }
  }
  return {
    ...metadata,
    amount: total !== undefined && total > 0 ? total / 1000 : result.amount,
    items: [...resolvedItems, ...discounts.values()],
  }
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
  const receipt = await extractFromImage(image, evidence, categories, ollama)
  return {
    ...receipt,
    categoryId: categories.some(({ id }) => String(id) === receipt.categoryId)
      ? receipt.categoryId
      : null,
  }
}

export type ReceiptExtractedInfo = Awaited<
  ReturnType<typeof extractExpenseInformationFromImage>
>
