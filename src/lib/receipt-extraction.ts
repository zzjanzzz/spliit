import { getCategories, getGroup } from '@/lib/api'
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { scanReceipt, type Receipt } from '@/lib/receipt-scan'
import {
  ReceiptProcessingError,
  runUntracked,
  type TrackReceiptStage,
} from '@/lib/receipt-scan-progress'

export async function extractExpenseInformationFromImage(
  groupId: string,
  imageUrl: string,
  onOcrText?: (text: string) => void,
  {
    trackStage = runUntracked,
    preserveImageDetail = false,
    signal,
  }: {
    trackStage?: TrackReceiptStage
    preserveImageDetail?: boolean
    signal?: AbortSignal
  } = {},
): Promise<Receipt> {
  const { image, categories, apiBase, model, ocrModel } = await trackStage(
    'preparation',
    undefined,
    async () => {
      const { enableReceiptExtract } = await getRuntimeFeatureFlags()
      const {
        OLLAMA_BASE_URL,
        OLLAMA_RECEIPT_MODEL,
        OLLAMA_RECEIPT_OCR_MODEL,
      } = env
      if (
        !enableReceiptExtract ||
        !OLLAMA_BASE_URL ||
        !OLLAMA_RECEIPT_MODEL ||
        !OLLAMA_RECEIPT_OCR_MODEL
      )
        throw new ReceiptProcessingError(
          'configuration',
          'Receipt extraction is not configured.',
        )
      const document =
        typeof imageUrl === 'string' && parseDocumentUrl(imageUrl)
      if (!document || document.groupId !== groupId)
        throw new ReceiptProcessingError(
          'imageUnavailable',
          'Invalid receipt image.',
        )
      const group = await getGroup(groupId)
      if (!group || group.deleteAt)
        throw new ReceiptProcessingError(
          'imageUnavailable',
          'Invalid receipt image.',
        )
      const [image, categories] = await Promise.all([
        readDocumentImage(document.groupId, document.id).catch(() => {
          throw new ReceiptProcessingError(
            'imageUnavailable',
            'Receipt scan failed.',
          )
        }),
        getCategories(),
      ])
      return {
        image,
        categories,
        apiBase: `${OLLAMA_BASE_URL.replace(/\/+$/, '')}/api`,
        model: OLLAMA_RECEIPT_MODEL,
        ocrModel: OLLAMA_RECEIPT_OCR_MODEL,
      }
    },
  )

  try {
    const { receipt, metrics } = await scanReceipt(image, categories, {
      apiBase,
      model,
      apiKey: env.OLLAMA_API_KEY,
      timeoutSeconds: env.OLLAMA_RECEIPT_TIMEOUT_SECONDS,
      disableThinking: env.OLLAMA_RECEIPT_DISABLE_THINKING,
      keepModelsLoaded: env.OLLAMA_RECEIPT_KEEP_MODELS_LOADED,
      ocrModel,
      maxImageSide: env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE,
      preserveImageDetail,
      onOcrText,
      trackStage,
      signal,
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
