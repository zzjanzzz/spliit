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
          content: `Transcribe the purchased products and their line totals from this receipt.
Use one item per printed product line, with the full price for its quantity and no currency symbol.
Include separately charged taxes, fees, and discounts when they affect the total. Use negative amounts for discounts.
Skip subtotals, payment amounts, and change. Do not invent unreadable items.
Return the final receipt total as amount, a short expense title, the date as YYYY-MM-DD,
and a category ID from this list: ${categories.map(formatCategoryForAIPrompt).join(', ')}.
Use null for unknown receipt fields and an empty array when no items are readable.`,
          images: [image.toString('base64')],
        },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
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
