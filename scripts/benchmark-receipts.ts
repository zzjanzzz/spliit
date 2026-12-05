import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getCategories } from '@/lib/api'
import { env } from '@/lib/env'
import { prepareDocumentImage } from '@/lib/expense-document-storage'
import { prisma } from '@/lib/prisma'
import { scanReceipt, type Receipt } from '@/lib/receipt-scan'
import { z } from 'zod'

const corpusSchema = z
  .array(
    z.object({
      image: z.string().min(1),
      total: z.number(),
      currency: z.string().length(3).optional(),
      items: z
        .array(z.object({ name: z.string().min(1), amount: z.number() }))
        .min(1),
    }),
  )
  .min(1)

type Case = z.output<typeof corpusSchema>[number]

function score(receipt: Receipt, sample: Case) {
  function rowKey(name: string, amount: number) {
    return JSON.stringify([
      name.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' '),
      amount,
    ])
  }

  const expected = new Map<string, number>()
  for (const { name, amount } of sample.items) {
    const key = rowKey(name, amount)
    expected.set(key, (expected.get(key) ?? 0) + 1)
  }

  let matchingRows = 0
  for (const { name, amount } of receipt.items) {
    if (amount === null) continue
    const key = rowKey(name, amount)
    const remaining = expected.get(key) ?? 0
    if (remaining > 0) {
      matchingRows++
      expected.set(key, remaining - 1)
    }
  }

  const totalMatches = receipt.amount === sample.total
  const currencyMatches =
    !sample.currency || receipt.currencyCode === sample.currency
  return {
    matchingRows,
    expectedRows: sample.items.length,
    scannedRows: receipt.items.length,
    totalMatches,
    currencyMatches,
    exact:
      totalMatches &&
      currencyMatches &&
      matchingRows === sample.items.length &&
      receipt.items.length === sample.items.length,
  }
}

async function main() {
  const [filename, ...requestedModels] = process.argv.slice(2)
  if (!filename)
    throw new Error(
      'Usage: tsx --env-file=.env scripts/benchmark-receipts.ts corpus.json [model ...]',
    )
  if (!env.OLLAMA_BASE_URL) throw new Error('Set OLLAMA_BASE_URL in .env')
  const ocrModel = env.OLLAMA_RECEIPT_OCR_MODEL
  if (!ocrModel) throw new Error('Set OLLAMA_RECEIPT_OCR_MODEL in .env')
  const apiBase = `${env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api`
  const models = requestedModels.length
    ? requestedModels
    : [env.OLLAMA_RECEIPT_MODEL]
  const corpus = corpusSchema.parse(
    JSON.parse(await readFile(filename, 'utf8')),
  )
  const categories = await getCategories()

  for (const model of models) {
    if (!model)
      throw new Error('Specify a model argument or set OLLAMA_RECEIPT_MODEL')
    let exact = 0
    let failed = 0
    const times: number[] = []
    for (const [index, sample] of corpus.entries()) {
      const fixture = path.resolve(path.dirname(filename), sample.image)
      const photo = await prepareDocumentImage(await readFile(fixture))
      if (!photo) throw new Error(`Unsupported receipt image: ${sample.image}`)

      try {
        const { receipt, metrics } = await scanReceipt(photo.data, categories, {
          apiBase,
          model,
          ocrModel,
          apiKey: env.OLLAMA_API_KEY,
          timeoutSeconds: env.OLLAMA_RECEIPT_TIMEOUT_SECONDS,
          disableThinking: env.OLLAMA_RECEIPT_DISABLE_THINKING,
          maxImageSide: env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE,
        })
        const result = score(receipt, sample)
        exact += Number(result.exact)
        times.push(metrics.totalMs)
        console.log(JSON.stringify({ case: index + 1, ...metrics, ...result }))
      } catch (error) {
        failed++
        console.log(
          JSON.stringify({
            case: index + 1,
            model,
            ocrModel,
            error: error instanceof Error ? error.name : 'Unknown',
          }),
        )
      }
    }
    times.sort((a, b) => a - b)
    const middle = Math.floor(times.length / 2)
    const medianMs = times.length
      ? (times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2
      : null
    console.log(
      JSON.stringify({
        summary: true,
        model,
        ocrModel,
        receipts: corpus.length,
        exact,
        failed,
        medianMs,
      }),
    )
  }
}

main()
  .catch((error) => {
    console.error(
      error instanceof Error ? error.message : 'Receipt benchmark failed',
    )
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
