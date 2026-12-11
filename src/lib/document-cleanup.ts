import {
  hasDocumentReference,
  lockDocuments,
  UPLOAD_LIFETIME_MS,
} from '@/lib/document-access'
import { deleteDocumentImage } from '@/lib/expense-document-storage'
import { purgeExpiredExpenses } from '@/lib/expense-trash'
import { prisma } from '@/lib/prisma'

async function purgeUnreferencedUploads() {
  // URL and group checks match the serving policy. Never remove a file that's
  // shared by a recurring expense or still attached to a receipt scan.
  const uploads = await prisma.$queryRaw<{ id: string; groupId: string }[]>`
    SELECT u.id, u."groupId" FROM "DocumentUpload" u
    WHERE (u."expiresAt" IS NULL OR u."expiresAt" <= CURRENT_TIMESTAMP)
      AND NOT EXISTS (SELECT 1 FROM "ReceiptScan" s WHERE s.id = u.id AND s."groupId" = u."groupId")
      AND NOT EXISTS (
        SELECT 1 FROM "ExpenseDocument" d JOIN "Expense" e ON e.id = d."expenseId"
        WHERE e."groupId" = u."groupId"
          AND d.url = '/api/expense-documents/' || u."groupId" || '/' || u.id
      )
    LIMIT 200
  `
  for (const { id, groupId } of uploads) {
    await prisma.$transaction(async (tx) => {
      await lockDocuments(tx)
      if (await hasDocumentReference(tx, groupId, id)) return
      await deleteDocumentImage(groupId, id)
      await tx.documentUpload.deleteMany({ where: { id, groupId } })
    })
  }
}

const runtime = globalThis as typeof globalThis & {
  documentCleanupStarted?: boolean
}

export function startDocumentCleanup() {
  if (runtime.documentCleanupStarted) return
  runtime.documentCleanupStarted = true
  async function run() {
    try {
      await purgeExpiredExpenses()
      await purgeUnreferencedUploads()
      await prisma.securityUsage.deleteMany({
        where: { window: { lt: new Date(Date.now() - UPLOAD_LIFETIME_MS) } },
      })
    } catch (error) {
      console.warn(
        'Document cleanup could not complete',
        error instanceof Error ? error.name : 'Unknown',
      )
    } finally {
      setTimeout(run, 15 * 60 * 1000).unref()
    }
  }
  setTimeout(run, 30_000).unref()
}
