'use server'

import { getCategories } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { MAX_RECEIPT_AMOUNT, MAX_RECEIPT_ITEMS } from '@/lib/receipt-split'
import { formatCategoryForAIPrompt } from '@/lib/utils'
import { z } from 'zod'

const receiptResponseSchema = z.object({
  amount: z.number().positive().max(MAX_RECEIPT_AMOUNT).nullable(),
  categoryId: z.string().nullable(),
  currencyCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  date: z.iso.date().nullable(),
  title: z.string().trim().min(2).max(200).nullable(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        amount: z.number().min(-MAX_RECEIPT_AMOUNT).max(MAX_RECEIPT_AMOUNT),
      }),
    )
    .max(MAX_RECEIPT_ITEMS),
})

const ollamaResponseSchema = z.object({
  message: z.object({ content: z.string() }),
})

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
  const baseUrl = env.OLLAMA_BASE_URL.replace(/\/+$/, '')
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(env.OLLAMA_API_KEY && {
        Authorization: `Bearer ${env.OLLAMA_API_KEY}`,
      }),
    },
    body: JSON.stringify({
      model: env.OLLAMA_RECEIPT_MODEL,
      stream: false,
      format: z.toJSONSchema(receiptResponseSchema),
      options: { temperature: 0 },
      messages: [
        {
          role: 'user',
          content: `Transcribe receipt items in printed order. Match each product to the price printed on the same row, usually in the far-right column.
A nearby quantity × unit-price row belongs to its product. For example, “2 × 1.50” above a product with 3.00 on the right produces one item for 3.00.
Keep separately charged fees and discounts (negative). Skip subtotals, payment, change, and VAT already included in the item prices.
Check the sum against the printed total to spot prices read from neighbouring rows. Copy the printed prices as they appear and leave out unreadable items.
Return the printed grand total as amount, its printed ISO currency code (such as EUR) as currencyCode, a short title, and the date as YYYY-MM-DD.
Choose a category ID from: ${categories.map(formatCategoryForAIPrompt).join(', ')}.
Use null for unknown receipt fields and an empty array when no items are readable.`,
          images: [image.toString('base64')],
        },
      ],
    }),
    signal: AbortSignal.timeout(env.OLLAMA_RECEIPT_TIMEOUT_SECONDS * 1000),
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok)
    throw new Error(`Ollama request failed (${response.status}).`)

  const { message } = ollamaResponseSchema.parse(await response.json())
  const receipt = receiptResponseSchema.parse(JSON.parse(message.content))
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
