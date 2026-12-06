import { lstat, opendir } from 'node:fs/promises'
import path from 'node:path'
import {
  hasDocumentReference,
  lockDocuments,
  UPLOAD_LIFETIME_MS,
} from '@/lib/document-access'
import { env } from '@/lib/env'
import { deleteDocumentImage } from '@/lib/expense-document-storage'
import { isDocumentFileId, isDocumentGroupId } from '@/lib/expense-document-url'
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

// Register bytes of attachments created before the upload registry existed and
// clean up old orphan files. Lock only around individual legacy files.
async function reconcileLegacyFiles() {
  const root = await opendir(env.EXPENSE_DOCUMENTS_DIR).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return null
    },
  )
  if (!root) return
  const olderThan = Date.now() - UPLOAD_LIFETIME_MS
  for await (const group of root) {
    if (!group.isDirectory() || !isDocumentGroupId(group.name)) continue
    const groupId = group.name
    if (
      !(await prisma.group.findUnique({
        where: { id: groupId },
        select: { id: true },
      }))
    )
      continue
    const directory = path.join(env.EXPENSE_DOCUMENTS_DIR, groupId)
    const entries = await opendir(directory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      },
    )
    if (!entries) continue
    const uploads = await prisma.documentUpload.findMany({
      where: { groupId },
      select: { id: true },
    })
    const registered = new Set(uploads.map(({ id }) => id))
    for await (const entry of entries) {
      const match = /^(.+)\.jpg(?:\.tmp)?$/.exec(entry.name)
      const id = match?.[1]
      if (!entry.isFile() || !id || !isDocumentFileId(id)) continue
      if (registered.has(id)) continue
      await prisma.$transaction(async (tx) => {
        await lockDocuments(tx)
        if (
          await tx.documentUpload.findUnique({
            where: { id },
            select: { id: true },
          })
        )
          return
        const file = await lstat(path.join(directory, entry.name)).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error
            return null
          },
        )
        if (!file?.isFile()) return
        if (await hasDocumentReference(tx, groupId, id)) {
          if (entry.name.endsWith('.jpg'))
            await tx.documentUpload.create({
              data: { id, groupId, bytes: file.size },
            })
        } else if (file.mtimeMs <= olderThan) {
          await deleteDocumentImage(groupId, id)
        }
      })
    }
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
      await reconcileLegacyFiles()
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
