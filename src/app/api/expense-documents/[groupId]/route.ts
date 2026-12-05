import { getGroup } from '@/lib/api'
import {
  prepareDocumentImage,
  storeDocumentImage,
} from '@/lib/expense-document-storage'
import {
  isDocumentGroupId,
  MAX_DOCUMENT_BYTES,
} from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'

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
    const group = await getGroup(groupId)
    if (!group || group.deleteAt) return new Response(null, { status: 404 })

    const data = await readLimitedHttpRequest(request, MAX_DOCUMENT_BYTES)
    if (data instanceof Response) return data
    if (!data) return new Response(null, { status: 413 })

    const image = await prepareDocumentImage(data)
    if (!image) return new Response(null, { status: 415 })

    return Response.json(await storeDocumentImage(groupId, image), {
      status: 201,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } finally {
    activeImageUploads--
  }
}
