import { hasAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'
import { reserveUsage } from '@/lib/security-usage'
import {
  MAX_SPLITWISE_CSV_BYTES,
  parseSplitwiseCsv,
  SplitwiseCsvError,
} from '@/lib/splitwise-csv'
import { importSplitwiseGroups } from '@/lib/splitwise-import'
import { z } from 'zod'

const importSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .refine((value) => !value.includes('\0')),
  csv: z.string().min(1).max(MAX_SPLITWISE_CSV_BYTES),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{21}$/),
})
const headers = { 'Cache-Control': 'private, no-store' }

export async function POST(request: Request) {
  if (!isSameOriginWrite(request) || !request.headers.has('origin'))
    return new Response(null, { status: 403, headers })
  if (!env.SPLIIT_ADMIN_PASSWORD || !(await hasAdminSession()))
    return new Response(null, { status: 401, headers })
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return new Response(null, { status: 415, headers })

  // CSV quotes and newlines expand when wrapped in JSON.
  const body = await readLimitedHttpRequest(
    request,
    MAX_SPLITWISE_CSV_BYTES * 3,
  )
  if (body instanceof Response) return body
  if (!body) return new Response(null, { status: 413, headers })
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return new Response(null, { status: 400, headers })
  }
  const input = importSchema.safeParse(raw)
  if (!input.success) return new Response(null, { status: 400, headers })
  if (Buffer.byteLength(input.data.csv) > MAX_SPLITWISE_CSV_BYTES)
    return new Response(null, { status: 413, headers })

  let parsed
  try {
    parsed = parseSplitwiseCsv(input.data.csv)
  } catch (error) {
    if (error instanceof SplitwiseCsvError)
      return Response.json(
        { issue: error.issue, line: error.line },
        { status: 422, headers },
      )
    throw error
  }
  if (!(await reserveUsage('groups')))
    return new Response(null, { status: 429, headers })

  const groups = await importSplitwiseGroups(parsed, {
    ...input.data,
    secret: env.SPLIIT_ADMIN_PASSWORD,
  })
  return Response.json({ groups }, { headers })
}
