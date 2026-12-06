import { readLimitedBody } from '@/lib/request-body'
import { Agent, fetch } from 'undici'
import { z } from 'zod'

export const ollamaMetricsSchema = z.object({
  done_reason: z.enum(['stop', 'length']).optional().catch(undefined),
  load_duration: z.number().nullish(),
  prompt_eval_count: z.number().nullish(),
  prompt_eval_duration: z.number().nullish(),
  eval_count: z.number().nullish(),
  eval_duration: z.number().nullish(),
})

export const ollamaResponseSchema = ollamaMetricsSchema.extend({
  message: z.object({
    content: z.string().max(128 * 1024),
    tool_calls: z.array(z.never()).max(0).nullish(),
  }),
})

export function modelTimings(data: z.output<typeof ollamaMetricsSchema>) {
  const ms = (ns?: number | null) =>
    ns == null ? undefined : Math.round(ns / 1e6)
  return {
    doneReason: data.done_reason,
    modelLoadMs: ms(data.load_duration),
    promptTokens: data.prompt_eval_count ?? undefined,
    promptMs: ms(data.prompt_eval_duration),
    outputTokens: data.eval_count ?? undefined,
    generationMs: ms(data.eval_duration),
  }
}

export type OllamaConnection = {
  endpoint: string
  apiKey?: string
  signal: AbortSignal
}

export class OllamaHttpError extends Error {
  constructor(readonly status: number) {
    super(`Ollama request failed (${status}).`)
    this.name = 'OllamaHttpError'
  }
}

// Use fetch and its dispatcher from the same Undici version. Each receipt's
// AbortSignal enforces the deadline, including Ollama's time to send headers.
const ollamaDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 })

export async function requestOllama(ollama: OllamaConnection, payload: object) {
  const response = await fetch(ollama.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ollama.apiKey && { Authorization: `Bearer ${ollama.apiKey}` }),
    },
    body: JSON.stringify(payload),
    signal: ollama.signal,
    dispatcher: ollamaDispatcher,
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    throw new OllamaHttpError(response.status)
  }

  const body = await readLimitedBody(response, 256 * 1024)
  if (!body) throw new Error('Ollama response exceeds the size limit.')
  return JSON.parse(body.toString('utf8')) as unknown
}
