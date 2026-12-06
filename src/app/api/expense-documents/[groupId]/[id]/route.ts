import { hasDocumentReference, pendingDocument } from '@/lib/document-access'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { isDocumentFileId, isDocumentGroupId } from '@/lib/expense-document-url'
import { availableGroup } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ groupId: string; id: string }> },
) {
  const { groupId, id } = await params
  if (!isDocumentGroupId(groupId) || !isDocumentFileId(id)) {
    return new Response(null, { status: 404 })
  }

  try {
    if (!(await availableGroup(groupId)))
      return new Response(null, { status: 404 })
    if (
      !(await hasDocumentReference(prisma, groupId, id)) &&
      !(await pendingDocument(prisma, groupId, id))
    )
      return new Response(null, { status: 404 })
    const image = await readDocumentImage(groupId, id)

    return new Response(new Uint8Array(image), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    })
  } catch (error) {
    if (
      ['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')
    ) {
      return new Response(null, { status: 404 })
    }
    throw error
  }
}
