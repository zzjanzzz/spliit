import { randomUUID } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import type { Locale } from '@/i18n/request'
import {
  claimDocumentAttachments,
  DocumentUnavailable,
} from '@/lib/document-access'
import { env } from '@/lib/env'
import { documentUploadPath } from '@/lib/expense-document-url'
import { prisma } from '@/lib/prisma'
import type { SavedReceiptItems } from '@/lib/receipt-items'
import type { Receipt } from '@/lib/receipt-scan'
import type { ReceiptScanDiagnostics } from '@/lib/receipt-scan-progress'
import type { ReceiptTranslationItem } from '@/lib/receipt-translation'
import { TRPCError } from '@trpc/server'

export type ReceiptStatus =
  'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | 'CANCELLED'
type JobKey = { groupId: string; id: string }
type JobSummary = {
  id: string
  title: string | null
  status: ReceiptStatus
  width: number
  height: number
  createdAt: Date
  queuedAt: Date
  cancelling: boolean
}
export type ReceiptDraft = {
  id: string
  items: SavedReceiptItems
  amount?: number | null
  wholeReceiptParticipants?: string[]
}
type ScanResult = Receipt & { translations?: ReceiptTranslationItem[] }
type JobDetails = JobSummary & {
  result: ScanResult | null
  draft: ReceiptDraft | null
  ocrText: string | null
  translationLocale: Locale | null
  preserveImageDetail: boolean
}
type ClaimedScan = JobKey & {
  leaseUntil: Date
  translationLocale: Locale | null
  preserveImageDetail: boolean
}

const MAX_SCANS_PER_GROUP = 20
const MAX_PENDING_SCANS = 30

// Serialize admissions and claims across Node processes. The transaction holds
// the lock briefly. The persisted lease protects the longer Ollama call.
export async function lockReceiptQueue(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1282759083)`
}

async function checkActiveGroup(tx: Prisma.TransactionClient, groupId: string) {
  const groups = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Group" WHERE id = ${groupId} AND "deleteAt" IS NULL
  `
  if (!groups.length) throw new TRPCError({ code: 'NOT_FOUND' })
}

async function checkQueueCapacity(tx: Prisma.TransactionClient) {
  const [counts] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM "ReceiptScan" s
    JOIN "Group" g ON g.id = s."groupId" AND g."deleteAt" IS NULL
    WHERE s.status IN ('QUEUED', 'RUNNING')
  `
  if (counts.count >= MAX_PENDING_SCANS) {
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
  }
}

export function enqueueReceiptScan(
  {
    groupId,
    id,
    width,
    height,
    translationLocale,
  }: JobKey & { width: number; height: number; translationLocale?: Locale },
  database?: Prisma.TransactionClient,
) {
  const enqueue = async (tx: Prisma.TransactionClient) => {
    await lockReceiptQueue(tx)
    await checkActiveGroup(tx, groupId)
    const existing = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "ReceiptScan" WHERE "groupId" = ${groupId} AND id = ${id}
    `
    if (existing.length) return
    const [counts] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM "ReceiptScan" WHERE "groupId" = ${groupId}
    `
    if (counts.count >= MAX_SCANS_PER_GROUP) {
      throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
    }
    await checkQueueCapacity(tx)
    try {
      await claimDocumentAttachments(tx, groupId, [
        { url: `${documentUploadPath(groupId)}/${id}` },
      ])
    } catch (error) {
      if (error instanceof DocumentUnavailable)
        throw new TRPCError({ code: 'NOT_FOUND' })
      throw error
    }
    await tx.$executeRaw`
      INSERT INTO "ReceiptScan" (id, "groupId", width, height, "translationLocale")
      VALUES (${id}, ${groupId}, ${width}, ${height}, ${translationLocale ?? null})
      ON CONFLICT (id) DO NOTHING
    `
  }
  return database ? enqueue(database) : prisma.$transaction(enqueue)
}

export function listReceiptScans(groupId: string) {
  return prisma.$queryRaw<
    (JobSummary & { translationStatus: 'QUEUED' | 'RUNNING' | null })[]
  >`
    SELECT s.id, s.width, s.height, s.status::text AS status,
           s."createdAt", s."queuedAt", s.result->>'title' AS title,
           COALESCE(s.status = 'CANCELLED' AND s."leaseUntil" > CURRENT_TIMESTAMP, false) AS cancelling,
           CASE WHEN s.status = 'RUNNING' AND s.diagnostics #>> '{translation,status}' = 'running' THEN 'RUNNING'
             ELSE (SELECT j.status::text FROM "ReceiptTranslationJob" j
               WHERE j."scanId" = s.id
                 AND (j.status = 'QUEUED' OR (j.status = 'RUNNING' AND j."leaseUntil" > CURRENT_TIMESTAMP))
               ORDER BY j.status DESC LIMIT 1)
           END AS "translationStatus"
    FROM "ReceiptScan" s JOIN "Group" g ON g.id = s."groupId"
    WHERE s."groupId" = ${groupId} AND g."deleteAt" IS NULL
    ORDER BY s."createdAt" DESC, s.id
    LIMIT ${MAX_SCANS_PER_GROUP}
  `
}

export function listAdminReceiptScans() {
  return prisma.$queryRaw<
    {
      id: string
      groupName: string
      status: ReceiptStatus
      queuedAt: Date
      cancelling: boolean
      diagnostics: ReceiptScanDiagnostics | null
      translationRequested: boolean
    }[]
  >`
    SELECT s.id, g.name AS "groupName", s.status::text AS status, s."queuedAt",
           s.diagnostics, s."translationLocale" IS NOT NULL AS "translationRequested",
           COALESCE(s.status = 'CANCELLED' AND s."leaseUntil" > CURRENT_TIMESTAMP, false) AS cancelling
    FROM "ReceiptScan" s JOIN "Group" g ON g.id = s."groupId"
    WHERE g."deleteAt" IS NULL
    ORDER BY CASE s.status WHEN 'RUNNING' THEN 0 WHEN 'QUEUED' THEN 1 ELSE 2 END,
             CASE WHEN s.status = 'QUEUED' THEN s."queuedAt" END,
             s."queuedAt" DESC, s.id
    LIMIT 50
  `
}

export async function getReceiptScan({ groupId, id }: JobKey) {
  const [job] = await prisma.$queryRaw<JobDetails[]>`
    SELECT s.id, s.width, s.height, s.status::text AS status,
           s."createdAt", s."queuedAt", s.result->>'title' AS title, s.result, s.draft, s."ocrText",
           COALESCE(s.status = 'CANCELLED' AND s."leaseUntil" > CURRENT_TIMESTAMP, false) AS cancelling,
           s."translationLocale", s."preserveImageDetail"
    FROM "ReceiptScan" s JOIN "Group" g ON g.id = s."groupId"
    WHERE s."groupId" = ${groupId} AND s.id = ${id} AND g."deleteAt" IS NULL
  `
  if (!job) throw new TRPCError({ code: 'NOT_FOUND' })
  return job
}

export async function saveReceiptDraft(
  {
    groupId,
    id,
    items,
    amount,
    wholeReceiptParticipants,
  }: JobKey & Omit<ReceiptDraft, 'id'>,
  tx: Prisma.TransactionClient,
) {
  const draft = { id: randomUUID(), items, amount, wholeReceiptParticipants }
  const updated = await tx.$executeRaw`
    UPDATE "ReceiptScan" SET draft = ${JSON.stringify(draft)}::jsonb
    WHERE "groupId" = ${groupId} AND id = ${id}
      AND (status IN ('READY', 'FAILED') OR (status = 'CANCELLED' AND COALESCE("leaseUntil" <= CURRENT_TIMESTAMP, true)))
  `
  if (!updated) throw new TRPCError({ code: 'CONFLICT' })
  return draft.id
}

export function retryReceiptScan({
  groupId,
  id,
  preserveImageDetail = false,
}: JobKey & {
  preserveImageDetail?: boolean
}) {
  return prisma.$transaction(async (tx) => {
    await lockReceiptQueue(tx)
    await checkActiveGroup(tx, groupId)
    await checkQueueCapacity(tx)
    const updated = await tx.$executeRaw`
      UPDATE "ReceiptScan" SET status = 'QUEUED', "queuedAt" = CURRENT_TIMESTAMP,
        "leaseUntil" = NULL, diagnostics = NULL,
        "preserveImageDetail" = ${preserveImageDetail}
      WHERE "groupId" = ${groupId} AND id = ${id}
        AND (status IN ('READY', 'FAILED') OR (status = 'CANCELLED' AND COALESCE("leaseUntil" <= CURRENT_TIMESTAMP, true)))
    `
    if (!updated) throw new TRPCError({ code: 'CONFLICT' })
  })
}

export async function cancelReceiptScan({
  groupId,
  id,
  queuedAt,
}: JobKey & { queuedAt: Date }) {
  const updated = await prisma.$executeRaw`
    UPDATE "ReceiptScan" s SET status = 'CANCELLED'
    FROM "Group" g
    WHERE s.id = ${id} AND s."groupId" = ${groupId} AND g.id = s."groupId" AND g."deleteAt" IS NULL
      AND s."queuedAt" = ${queuedAt} AND s.status IN ('QUEUED', 'RUNNING')
  `
  if (!updated) throw new TRPCError({ code: 'CONFLICT' })
}

export async function discardReceiptScan({ groupId, id }: JobKey) {
  const removed = await prisma.$executeRaw`
    DELETE FROM "ReceiptScan" WHERE "groupId" = ${groupId} AND id = ${id}
      AND status <> 'RUNNING'
      AND (status <> 'CANCELLED' OR COALESCE("leaseUntil" <= CURRENT_TIMESTAMP, true))
  `
  if (!removed) throw new TRPCError({ code: 'CONFLICT' })
}

export async function lockReceiptScanForExpense(
  tx: Prisma.TransactionClient,
  { groupId, id, draftId }: JobKey & { draftId?: string },
) {
  const [scan] = await tx.$queryRaw<
    {
      draft: ReceiptDraft | null
      ocrText: string | null
      translationLocale: Locale | null
      result: ScanResult | null
    }[]
  >`
    SELECT draft, "ocrText", "translationLocale", result FROM "ReceiptScan"
    WHERE "groupId" = ${groupId} AND id = ${id}
      AND (status IN ('READY', 'FAILED') OR (status = 'CANCELLED' AND COALESCE("leaseUntil" <= CURRENT_TIMESTAMP, true)))
    FOR UPDATE
  `
  if (!scan || (draftId && scan.draft?.id !== draftId))
    throw new TRPCError({ code: 'CONFLICT' })
  return {
    items: draftId && scan.draft?.items.length ? scan.draft.items : null,
    ocrText: scan.ocrText,
    translationLocale: scan.translationLocale,
    translations: scan.result?.translations,
  }
}

export async function claimReceiptScan() {
  // Avoid opening a transaction every time an idle server polls.
  const [pending] = await prisma.$queryRaw<{ available: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "ReceiptScan" s
      JOIN "Group" g ON g.id = s."groupId" AND g."deleteAt" IS NULL
      WHERE s.status = 'QUEUED'
         OR (s.status = 'RUNNING' AND s."leaseUntil" <= CURRENT_TIMESTAMP)
    ) AS available
  `
  if (!pending.available) return null

  return prisma.$transaction(async (tx) => {
    await lockReceiptQueue(tx)
    const [job] = await tx.$queryRaw<ClaimedScan[]>`
      UPDATE "ReceiptScan" job
      SET status = 'RUNNING', diagnostics = NULL,
          "leaseUntil" = CURRENT_TIMESTAMP + make_interval(secs =>
            ${env.OLLAMA_RECEIPT_TIMEOUT_SECONDS}::double precision
            * CASE WHEN job."translationLocale" IS NULL THEN 1 ELSE 2 END + 60
          )
      WHERE job.id = (
        SELECT s.id FROM "ReceiptScan" s
        JOIN "Group" g ON g.id = s."groupId" AND g."deleteAt" IS NULL
        WHERE (s.status = 'QUEUED'
           OR (s.status = 'RUNNING' AND s."leaseUntil" <= CURRENT_TIMESTAMP))
          AND NOT EXISTS (
            SELECT 1 FROM "ReceiptScan"
            WHERE status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" > CURRENT_TIMESTAMP
          )
          AND NOT EXISTS (
            SELECT 1 FROM "ReceiptTranslationJob"
            WHERE status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" > CURRENT_TIMESTAMP
          )
        ORDER BY s."queuedAt", s.id
        LIMIT 1
        FOR UPDATE OF s SKIP LOCKED
      )
      RETURNING job.id, job."groupId", job."leaseUntil", job."translationLocale", job."preserveImageDetail"
    `
    return job ?? null
  })
}

export async function isReceiptScanRunning(job: ClaimedScan) {
  const [row] = await prisma.$queryRaw<{ running: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "ReceiptScan"
      WHERE id = ${job.id} AND status = 'RUNNING' AND "leaseUntil" = ${job.leaseUntil}) AS running
  `
  return row.running
}

export function updateReceiptScanDiagnostics(
  job: ClaimedScan,
  diagnostics: ReceiptScanDiagnostics,
) {
  return prisma.$executeRaw`
    UPDATE "ReceiptScan" SET diagnostics = ${JSON.stringify(diagnostics)}::jsonb
    WHERE id = ${job.id} AND "groupId" = ${job.groupId} AND status = 'RUNNING'
      AND "leaseUntil" = ${job.leaseUntil}
  `
}

export async function finishReceiptScan(
  job: ClaimedScan,
  receipt: ScanResult | null,
  ocrText: string | null,
  diagnostics: ReceiptScanDiagnostics,
) {
  // A worker that resumes after its lease expired must not overwrite a newer
  // worker's result. Keep the last successful extraction on a failed rescan.
  const result = receipt ? JSON.stringify(receipt) : null
  await prisma.$executeRaw`
    UPDATE "ReceiptScan"
    SET status = CASE WHEN status = 'CANCELLED' THEN status ELSE ${receipt ? 'READY' : 'FAILED'}::"ReceiptScanStatus" END,
        "leaseUntil" = NULL,
        result = CASE WHEN status = 'CANCELLED' THEN COALESCE(result, ${result}::jsonb)
                      ELSE COALESCE(${result}::jsonb, result) END,
        "ocrText" = COALESCE(${ocrText}, "ocrText"),
        diagnostics = ${JSON.stringify(diagnostics)}::jsonb,
        draft = CASE WHEN ${receipt !== null} AND status = 'RUNNING' THEN NULL ELSE draft END
    WHERE id = ${job.id} AND "groupId" = ${job.groupId} AND status IN ('RUNNING', 'CANCELLED')
      AND "leaseUntil" = ${job.leaseUntil}
  `
}
