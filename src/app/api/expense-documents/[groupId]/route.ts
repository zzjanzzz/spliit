import {
  DocumentQuotaExceeded,
  DocumentUnavailable,
  savePendingUpload,
} from '@/lib/document-access'
import { prepareDocumentImage } from '@/lib/expense-document-storage'
import {
  isDocumentGroupId,
  MAX_DOCUMENT_BYTES,
} from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { availableGroup } from '@/lib/group-availability'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'
import { reserveUsage } from '@/lib/security-usage'

let activeImageUploads = 0

export async function POST(
  request: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  if (!isSameOriginWrite(request)) return new Response(null, { status: 403 })
  const flags = await getRuntimeFeatureFlags()
  const { groupId } = await params
  if (!flags.enableExpenseDocuments || !isDocumentGroupId(groupId)) {
    return new Response(null, { status: 404 })
  }

  if (
    !['image/jpeg', 'image/png'].includes(
      request.headers.get('content-type') ?? '',
    )
  ) {
    return new Response(null, { status: 415 })
  }

  if (!request.body) return new Response(null, { status: 400 })
  if (activeImageUploads >= 4) {
    return new Response(null, { status: 429, headers: { 'Retry-After': '5' } })
  }
  activeImageUploads++
  try {
    if (!(await availableGroup(groupId, true)))
      return new Response(null, { status: 404 })
    if (!(await reserveUsage('uploads', groupId)))
      return new Response(null, { status: 429 })

    const data = await readLimitedHttpRequest(request, MAX_DOCUMENT_BYTES)
    if (data instanceof Response) return data
    if (!data) return new Response(null, { status: 413 })

    const image = await prepareDocumentImage(data)
    if (!image) return new Response(null, { status: 415 })

    return Response.json(await savePendingUpload(groupId, image), {
      status: 201,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    if (error instanceof DocumentQuotaExceeded)
      return new Response(null, { status: 507 })
    if (error instanceof DocumentUnavailable)
      return new Response(null, { status: 404 })
    throw error
  } finally {
    activeImageUploads--
  }
}
