'use server'

import { getCategories, getGroup } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { scanReceipt, type Receipt } from '@/lib/receipt-scan'

const activeScans = new Set<string>()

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

  const document = typeof imageUrl === 'string' && parseDocumentUrl(imageUrl)
  if (
    !document ||
    document.groupId !== groupId ||
    typeof useOcr !== 'boolean'
  ) {
    throw new Error('Invalid receipt image.')
  }

  if (activeScans.has(groupId) || activeScans.size >= 2)
    throw new Error('Receipt scanner is busy.')
  activeScans.add(groupId)
  try {
    const group = await getGroup(groupId)
    if (!group || group.deleteAt) throw new Error('Invalid receipt image.')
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
  } catch (error) {
    // Validation errors can contain receipt or model text. Expose a generic
    // failure to the framework instead of logging the untrusted response.
    if (error instanceof Error && error.name === 'TimeoutError')
      throw new Error('Receipt scanner timed out.')
    throw new Error('Receipt scan failed.')
  } finally {
    activeScans.delete(groupId)
  }
}

export type ReceiptExtractedInfo = Receipt
