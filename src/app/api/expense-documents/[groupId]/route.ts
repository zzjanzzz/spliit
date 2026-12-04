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

export async function POST(
  request: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const flags = await getRuntimeFeatureFlags()
  const { groupId } = await params
  if (!flags.enableExpenseDocuments || !isDocumentGroupId(groupId)) {
    return new Response(null, { status: 404 })
  }

  const group = await getGroup(groupId)
  if (!group || group.deleteAt) return new Response(null, { status: 404 })

  if (
    !['image/jpeg', 'image/png'].includes(
      request.headers.get('content-type') ?? '',
    )
  ) {
    return new Response(null, { status: 415 })
  }

  if (Number(request.headers.get('content-length')) > MAX_DOCUMENT_BYTES) {
    return new Response(null, { status: 413 })
  }

  const reader = request.body?.getReader()
  if (!reader) return new Response(null, { status: 400 })

  let size = 0
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel()
      return new Response(null, { status: 413 })
    }
    chunks.push(value)
  }

  const image = await prepareDocumentImage(Buffer.concat(chunks, size))
  if (!image) return new Response(null, { status: 415 })

  return Response.json(await storeDocumentImage(groupId, image), {
    status: 201,
  })
}
