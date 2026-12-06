import { randomUUID } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { storeDocumentImage } from '@/lib/expense-document-storage'
import {
  documentUploadPath,
  parseDocumentUrl,
} from '@/lib/expense-document-url'
import { prisma } from '@/lib/prisma'

export const UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000
const MiB = 1024 ** 2
const groupLimit = 250 * MiB
const instanceLimit = 2000 * MiB

// Attachment creation, uploads and garbage collection must agree on when an
// image has a live reference. This lock is also shared across Node processes.
export async function lockDocuments(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1282759084)`
}

export async function hasDocumentReference(
  db: Prisma.TransactionClient,
  groupId: string,
  id: string,
) {
  const [attached, queued] = await Promise.all([
    db.expenseDocument.findFirst({
      where: {
        url: `${documentUploadPath(groupId)}/${id}`,
        Expense: { groupId },
      },
      select: { id: true },
    }),
    db.receiptScan.findFirst({ where: { groupId, id }, select: { id: true } }),
  ])
  return !!(attached || queued)
}

export async function pendingDocument(
  db: Prisma.TransactionClient,
  groupId: string,
  id: string,
) {
  return db.documentUpload.findFirst({
    where: { id, groupId, expiresAt: { gt: new Date() } },
    select: { id: true },
  })
}

export async function savePendingUpload(
  groupId: string,
  image: Parameters<typeof storeDocumentImage>[1],
) {
  const id = randomUUID()
  await prisma.$transaction(async (tx) => {
    await lockDocuments(tx)
    // Group existence also protects the FK if deletion was scheduled while validating the image.
    if (
      !(await tx.group.findFirst({
        where: { id: groupId, deleteAt: null },
        select: { id: true },
      }))
    )
      throw new DocumentUnavailable()
    const [used] = await tx.$queryRaw<{ instance: bigint; group: bigint }[]>`
      SELECT COALESCE(SUM(bytes), 0) AS instance,
             COALESCE(SUM(bytes) FILTER (WHERE "groupId" = ${groupId}), 0) AS "group"
      FROM "DocumentUpload"
    `
    const bytes = image.data.length
    if (
      used.instance > BigInt(instanceLimit - bytes) ||
      used.group > BigInt(groupLimit - bytes)
    )
      throw new DocumentQuotaExceeded()
    await tx.documentUpload.create({
      data: {
        id,
        groupId,
        bytes,
        expiresAt: new Date(Date.now() + UPLOAD_LIFETIME_MS),
      },
    })
  })
  try {
    return await storeDocumentImage(groupId, image, id)
  } catch (error) {
    await prisma.documentUpload.deleteMany({ where: { id, groupId } })
    throw error
  }
}

export class DocumentQuotaExceeded extends Error {}
export class DocumentUnavailable extends Error {}

export async function claimDocumentAttachments(
  tx: Prisma.TransactionClient,
  groupId: string,
  documents: { url: string }[],
) {
  if (!documents.length) return
  await lockDocuments(tx)
  for (const { url } of documents) {
    const document = parseDocumentUrl(url)
    if (!document || document.groupId !== groupId)
      throw new DocumentUnavailable()
    if (
      !(await pendingDocument(tx, groupId, document.id)) &&
      !(await hasDocumentReference(tx, groupId, document.id))
    )
      throw new DocumentUnavailable()
    await tx.documentUpload.updateMany({
      where: { id: document.id, groupId },
      data: { expiresAt: null },
    })
  }
}
