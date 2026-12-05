import { getCategories, getGroup } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { scanReceipt, type Receipt } from '@/lib/receipt-scan'

export async function extractExpenseInformationFromImage(
  groupId: string,
  imageUrl: string,
  onOcrText?: (text: string) => void,
): Promise<Receipt> {
  const { enableReceiptExtract } = await getRuntimeFeatureFlags()
  if (
    !enableReceiptExtract ||
    !env.OLLAMA_BASE_URL ||
    !env.OLLAMA_RECEIPT_OCR_MODEL ||
    !env.OLLAMA_RECEIPT_MODEL
  ) {
    throw new Error('Receipt extraction is not configured.')
  }

  const document = typeof imageUrl === 'string' && parseDocumentUrl(imageUrl)
  if (!document || document.groupId !== groupId) {
    throw new Error('Invalid receipt image.')
  }

  try {
    const group = await getGroup(groupId)
    if (!group || group.deleteAt) throw new Error('Invalid receipt image.')
    const [image, categories] = await Promise.all([
      readDocumentImage(document.groupId, document.id),
      getCategories(),
    ])
    const { receipt, metrics } = await scanReceipt(image, categories, {
      apiBase: `${env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api`,
      model: env.OLLAMA_RECEIPT_MODEL,
      apiKey: env.OLLAMA_API_KEY,
      timeoutSeconds: env.OLLAMA_RECEIPT_TIMEOUT_SECONDS,
      disableThinking: env.OLLAMA_RECEIPT_DISABLE_THINKING,
      ocrModel: env.OLLAMA_RECEIPT_OCR_MODEL,
      maxImageSide: env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE,
      onOcrText,
    })
    console.info('Receipt scan completed', metrics)
    return receipt
  } catch (error) {
    // Validation errors can contain receipt or model text. Expose a generic
    // failure to the framework instead of logging the untrusted response.
    if (error instanceof Error && error.name === 'TimeoutError')
      throw new Error('Receipt scanner timed out.')
    throw new Error('Receipt scan failed.')
  }
}
