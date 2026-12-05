import { documentUploadPath } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { extractExpenseInformationFromImage } from '@/lib/receipt-extraction'
import { claimReceiptScan, finishReceiptScan } from '@/lib/receipt-queue'

const runtime = globalThis as typeof globalThis & {
  receiptWorkerStarted?: boolean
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
        await finishReceiptScan(job, receipt, ocrText)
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
