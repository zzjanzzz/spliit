'use server'

import { getCategories } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { scanReceipt, type Receipt } from '@/lib/receipt-scan'

export async function extractExpenseInformationFromImage(
  groupId: string,
  imageUrl: string,
  useOcr = true,
): Promise<Receipt> {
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
  const { receipt, metrics } = await scanReceipt(image, categories, {
    endpoint: `${env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api/chat`,
    model: env.OLLAMA_RECEIPT_MODEL,
    apiKey: env.OLLAMA_API_KEY,
    timeoutSeconds: env.OLLAMA_RECEIPT_TIMEOUT_SECONDS,
    ocrLanguages: useOcr ? env.OLLAMA_RECEIPT_OCR_LANGUAGES : undefined,
    maxImageSide: env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE,
  })
  console.info('Receipt scan completed', metrics)
  return receipt
}

export type ReceiptExtractedInfo = Receipt
