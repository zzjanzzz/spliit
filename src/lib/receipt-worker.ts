import { env } from '@/lib/env'
import { documentUploadPath } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { extractExpenseInformationFromImage } from '@/lib/receipt-extraction'
import {
  claimReceiptScan,
  finishReceiptScan,
  updateReceiptScanDiagnostics,
} from '@/lib/receipt-queue'
import {
  ReceiptProcessingError,
  receiptScanFailure,
  type ReceiptScanDiagnostics,
  type TrackReceiptStage,
} from '@/lib/receipt-scan-progress'
import { translateReceiptNames } from '@/lib/receipt-translation'
import { reserveUsage } from '@/lib/security-usage'

const runtime = globalThis as typeof globalThis & {
  receiptWorkerStarted?: boolean
}

async function translateScannedItems(
  groupId: string,
  names: string[],
  language: string,
  ocrText: string | null,
  trackStage: TrackReceiptStage,
) {
  const uniqueNames = [
    ...new Set(names.map((name) => name.trim()).filter(Boolean)),
  ]
  if (!uniqueNames.length) return
  return trackStage('translation', env.OLLAMA_RECEIPT_MODEL, async () => {
    if (!(await reserveUsage('translations', groupId)))
      throw new ReceiptProcessingError('translationLimit')
    const translations = await translateReceiptNames(
      uniqueNames,
      language,
      ocrText,
      {
        useReceiptModel: true,
      },
    )
    return translations.map((item, index) => ({
      name: uniqueNames[index],
      ...item,
    }))
  })
}

export async function startReceiptWorker() {
  if (
    !(await getRuntimeFeatureFlags()).enableReceiptExtract ||
    runtime.receiptWorkerStarted
  )
    return
  runtime.receiptWorkerStarted = true
  let databaseUnavailable = false

  const tick = async () => {
    let delay = 2000
    try {
      const job = await claimReceiptScan()
      databaseUnavailable = false
      if (job) {
        const diagnostics: ReceiptScanDiagnostics = {}
        const saveProgress = () =>
          updateReceiptScanDiagnostics(job, diagnostics).catch(() => undefined)
        const trackStage: TrackReceiptStage = async (stage, model, work) => {
          const startedAt = new Date().toISOString()
          diagnostics[stage] = { status: 'running', startedAt, model }
          await saveProgress()
          const started = performance.now()
          const timing = () => ({
            startedAt,
            model,
            durationMs: Math.round(performance.now() - started),
          })
          try {
            const result = await work()
            diagnostics[stage] = { status: 'done', ...timing() }
            return result
          } catch (error) {
            diagnostics[stage] = {
              status: 'failed',
              ...timing(),
              ...receiptScanFailure(error),
            }
            throw error
          } finally {
            await saveProgress()
          }
        }
        const imageUrl = `${documentUploadPath(job.groupId)}/${job.id}`
        let ocrText: string | null = null
        const receipt = await extractExpenseInformationFromImage(
          job.groupId,
          imageUrl,
          (text) => {
            ocrText = text
          },
          { trackStage, preserveImageDetail: job.preserveImageDetail },
        ).catch(() => null)
        const translations =
          receipt && job.translationLocale
            ? await translateScannedItems(
                job.groupId,
                receipt.items.map(({ name }) => name),
                job.translationLocale,
                ocrText,
                trackStage,
              ).catch(() => undefined)
            : undefined
        await finishReceiptScan(
          job,
          receipt && { ...receipt, translations },
          ocrText,
          diagnostics,
        )
        delay = 0
      }
    } catch (error) {
      if (!databaseUnavailable) {
        console.warn(
          'Receipt queue database unavailable',
          error instanceof Error ? error.name : 'Unknown',
        )
      }
      databaseUnavailable = true
      delay = 5000
    } finally {
      setTimeout(tick, delay).unref()
    }
  }

  void tick()
}
