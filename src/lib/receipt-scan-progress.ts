import { OllamaHttpError } from '@/lib/ollama'
import { ZodError } from 'zod'

export const receiptScanStages = [
  'preparation',
  'ocr',
  'formatting',
  'translation',
] as const

type ReceiptScanStage = (typeof receiptScanStages)[number]

export type ReceiptScanFailure =
  | 'configuration'
  | 'imageUnavailable'
  | 'tokenLimit'
  | 'emptyOcr'
  | 'transcriptTooLong'
  | 'invalidResponse'
  | 'timeout'
  | 'ollamaHttp'
  | 'translationLimit'
  | 'cancelled'
  | 'unexpected'

export type ReceiptScanDiagnostics = Partial<
  Record<
    ReceiptScanStage,
    {
      status: 'running' | 'done' | 'failed'
      startedAt: string
      model?: string
      durationMs?: number
      failure?: ReceiptScanFailure
      httpStatus?: number
    }
  >
>

export class ReceiptProcessingError extends Error {
  constructor(
    readonly failure: ReceiptScanFailure,
    message: string = failure,
  ) {
    super(message)
    this.name = 'ReceiptProcessingError'
  }
}

export function receiptScanFailure(error: unknown): {
  failure: ReceiptScanFailure
  httpStatus?: number
} {
  if (error instanceof ReceiptProcessingError) return { failure: error.failure }
  if (error instanceof OllamaHttpError)
    return { failure: 'ollamaHttp', httpStatus: error.status }
  if (error instanceof SyntaxError || error instanceof ZodError)
    return { failure: 'invalidResponse' }
  if (error instanceof Error && error.name === 'TimeoutError')
    return { failure: 'timeout' }
  return { failure: 'unexpected' }
}

export type TrackReceiptStage = <T>(
  stage: ReceiptScanStage,
  model: string | undefined,
  work: () => Promise<T>,
) => Promise<T>

export const runUntracked: TrackReceiptStage = (_stage, _model, work) => work()
