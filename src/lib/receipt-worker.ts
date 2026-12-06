import { documentUploadPath } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { extractExpenseInformationFromImage } from '@/lib/receipt-extraction'
import { claimReceiptScan, finishReceiptScan } from '@/lib/receipt-queue'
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
) {
  const uniqueNames = [
    ...new Set(names.map((name) => name.trim()).filter(Boolean)),
  ]
  if (!uniqueNames.length || !(await reserveUsage('translations', groupId)))
    return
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
        const imageUrl = `${documentUploadPath(job.groupId)}/${job.id}`
        let ocrText: string | null = null
        const receipt = await extractExpenseInformationFromImage(
          job.groupId,
          imageUrl,
          (text) => {
            ocrText = text
          },
        ).catch(() => null)
        const translations =
          receipt && job.translationLocale
            ? await translateScannedItems(
                job.groupId,
                receipt.items.map(({ name }) => name),
                job.translationLocale,
                ocrText,
              ).catch(() => undefined)
            : undefined
        await finishReceiptScan(
          job,
          receipt && { ...receipt, translations },
          ocrText,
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
