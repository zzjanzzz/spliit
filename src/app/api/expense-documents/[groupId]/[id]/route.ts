import { readDocumentImage } from '@/lib/expense-document-storage'
import { isDocumentFileId, isDocumentGroupId } from '@/lib/expense-document-url'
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
    const image = await readDocumentImage(groupId, id)
    const group = await prisma.group.findFirst({
      where: {
        id: groupId,
        OR: [{ deleteAt: null }, { deleteAt: { gt: new Date() } }],
      },
      select: { id: true },
    })
    if (!group) return new Response(null, { status: 404 })

    return new Response(new Uint8Array(image), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return new Response(null, { status: 404 })
    }
    throw error
  }
}
