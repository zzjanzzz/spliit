import {
  PERF_INSTRUMENTATION_ENABLED,
  withPerfCounters,
  type PerfCounters,
} from '@/lib/perf-instrumentation'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'
import { createTRPCContext } from '@/trpc/init'
import { appRouter } from '@/trpc/routers/_app'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'

const handleRequest = (req: Request) =>
  fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    maxBatchSize: 20,
    responseMeta: () => ({ headers: { 'Cache-Control': 'private, no-store' } }),
    createContext: createTRPCContext,
  })

/**
 * Reports how much database work the request did, for the `perf/` suite.
 * Enabled by PERF_INSTRUMENTATION=1, as set by the benchmark launcher.
 */
const handler = async (req: Request) => {
  if (req.method === 'POST') {
    if (!isSameOriginWrite(req)) return new Response(null, { status: 403 })
    const procedures =
      new URL(req.url).pathname.split('/').at(-1)?.split(',') ?? []
    // Receipts and reviewed bulk splits can include shares for the full group.
    const hasLargeSplits = procedures.some(
      (name) =>
        name === 'groups.receipts.saveDraft' ||
        name === 'groups.expenses.updateReceipt' ||
        name === 'groups.expenses.bulkAddParticipants',
    )
    const maxBytes = hasLargeSplits ? 512 * 1024 : 256 * 1024
    const body = await readLimitedHttpRequest(req, maxBytes)
    if (body instanceof Response) return body
    if (!body) return new Response(null, { status: 413 })
    req = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      signal: req.signal,
      body: new Uint8Array(body),
    })
  }
  if (!PERF_INSTRUMENTATION_ENABLED) return handleRequest(req)

  const counters: PerfCounters = { queries: 0, dbMs: 0 }
  const response = await withPerfCounters(counters, () => handleRequest(req))

  // tRPC builds this Response itself, so its headers are mutable -- but a
  // response constructed from a fetch would not be, and this must never be the
  // reason a request fails.
  try {
    response.headers.set('x-perf-db-queries', String(counters.queries))
    response.headers.set('server-timing', `db;dur=${counters.dbMs.toFixed(1)}`)
    return response
  } catch {
    const headers = new Headers(response.headers)
    headers.set('x-perf-db-queries', String(counters.queries))
    headers.set('server-timing', `db;dur=${counters.dbMs.toFixed(1)}`)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

export { handler as GET, handler as POST }
