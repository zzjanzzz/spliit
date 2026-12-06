import { env } from '@/lib/env'
import { documentUploadPath } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { extractExpenseInformationFromImage } from '@/lib/receipt-extraction'
import {
  claimReceiptScan,
  finishReceiptScan,
  isReceiptScanRunning,
  updateReceiptScanDiagnostics,
} from '@/lib/receipt-queue'
import {
  ReceiptProcessingError,
  receiptScanFailure,
  type ReceiptScanDiagnostics,
  type TrackReceiptStage,
} from '@/lib/receipt-scan-progress'
import { translateReceiptNames } from '@/lib/receipt-translation'
import {
  claimReceiptTranslation,
  finishReceiptTranslation,
  isReceiptTranslationRunning,
} from '@/lib/receipt-translation-queue'
import { reserveUsage } from '@/lib/security-usage'

const runtime = globalThis as typeof globalThis & {
  receiptWorkerStarted?: boolean
}

async function watchCancellation(
  isRunning: () => Promise<boolean>,
  work: (signal: AbortSignal) => Promise<void>,
) {
  const controller = new AbortController()
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function check() {
    const running = await isRunning().catch(() => true)
    if (closed) return
    if (running) timer = setTimeout(() => void check(), 1000).unref()
    else controller.abort(new ReceiptProcessingError('cancelled'))
  }
  await check()
  try {
    await work(controller.signal)
  } finally {
    closed = true
    clearTimeout(timer)
  }
}

async function translateReceiptItems(
  groupId: string,
  names: string[],
  language: string,
  ocrText: string | null,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const uniqueNames = [
    ...new Set(names.map((name) => name.trim()).filter(Boolean)),
  ]
  if (!uniqueNames.length) return []
  if (!(await reserveUsage('translations', groupId)))
    throw new ReceiptProcessingError('translationLimit')
  const translations = await translateReceiptNames(
    uniqueNames,
    language,
    ocrText,
    signal,
  )
  return translations.map((item, index) => ({
    name: uniqueNames[index],
    ...item,
  }))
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
        await watchCancellation(
          () => isReceiptScanRunning(job),
          async (signal) => {
            const diagnostics: ReceiptScanDiagnostics = {}
            const saveProgress = () =>
              updateReceiptScanDiagnostics(job, diagnostics).catch(
                () => undefined,
              )
            const trackStage: TrackReceiptStage = async (
              stage,
              model,
              work,
            ) => {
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
                signal.throwIfAborted()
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
              {
                trackStage,
                preserveImageDetail: job.preserveImageDetail,
                signal,
              },
            ).catch(() => null)
            const { translationLocale } = job
            const translations =
              receipt && translationLocale
                ? await trackStage(
                    'translation',
                    env.OLLAMA_RECEIPT_MODEL,
                    () =>
                      translateReceiptItems(
                        job.groupId,
                        receipt.items.map(({ name }) => name),
                        translationLocale,
                        ocrText,
                        signal,
                      ),
                  ).catch(() => undefined)
                : undefined
            await finishReceiptScan(
              job,
              receipt && { ...receipt, translations },
              ocrText,
              diagnostics,
            )
          },
        )
        delay = 0
      } else {
        const translation = await claimReceiptTranslation()
        if (translation) {
          await watchCancellation(
            () => isReceiptTranslationRunning(translation),
            async (signal) => {
              const items = await translateReceiptItems(
                translation.groupId,
                translation.names,
                translation.targetLocale,
                translation.ocrText,
                signal,
              ).catch(() => null)
              await finishReceiptTranslation(translation, items)
            },
          )
          delay = 0
        }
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
