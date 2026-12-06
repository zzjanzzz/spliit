import { randomUUID } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import type { Locale } from '@/i18n/request'
import { env } from '@/lib/env'
import { prisma } from '@/lib/prisma'
import { lockReceiptQueue, type ReceiptStatus } from '@/lib/receipt-queue'
import type { ReceiptTranslationItem } from '@/lib/receipt-translation'
import { TRPCError } from '@trpc/server'

type Source = {
  groupId: string
  source: { type: 'scan' | 'expense'; id: string }
}
type Translation = {
  targetLocale: Locale
  status: ReceiptStatus
  result: ReceiptTranslationItem[] | null
  queuedAt: Date
  cancelling: boolean
}
type ClaimedTranslation = {
  id: string
  groupId: string
  targetLocale: Locale
  names: string[]
  ocrText: string | null
  leaseUntil: Date
}

export async function getReceiptTranslation({
  groupId,
  source,
  targetLocale,
}: Source & { targetLocale?: Locale }) {
  const [job] = await prisma.$queryRaw<Translation[]>`
    SELECT CASE WHEN j.status = 'RUNNING' AND (j."leaseUntil" IS NULL OR j."leaseUntil" <= CURRENT_TIMESTAMP)
             THEN 'FAILED' ELSE j.status::text END AS status,
           j."targetLocale", j.result, j."queuedAt",
           COALESCE(j.status = 'CANCELLED' AND j."leaseUntil" > CURRENT_TIMESTAMP, false) AS cancelling
    FROM "ReceiptTranslationJob" j JOIN "Group" g ON g.id = j."groupId"
    WHERE j."groupId" = ${groupId} AND g."deleteAt" IS NULL
      AND (j."scanId" = ${source.type === 'scan' ? source.id : null}
        OR j."expenseId" = ${source.type === 'expense' ? source.id : null})
      AND (${targetLocale ?? null}::text IS NULL OR j."targetLocale" = ${targetLocale ?? null})
      AND (j."expenseId" IS NULL OR EXISTS (SELECT 1 FROM "Expense" e WHERE e.id = j."expenseId" AND e."trashedAt" IS NULL))
    ORDER BY j."queuedAt" DESC, j.id
    LIMIT 1
  `
  return job ?? null
}

export function enqueueReceiptTranslation({
  groupId,
  source,
  targetLocale,
  names,
}: Source & { targetLocale: Locale; names: string[] }) {
  return prisma.$transaction(async (tx): Promise<Translation> => {
    await lockReceiptQueue(tx)
    const scanId = source.type === 'scan' ? source.id : null
    const expenseId = source.type === 'expense' ? source.id : null
    const [parent] =
      source.type === 'scan'
        ? await tx.$queryRaw<{ status: string }[]>`
          SELECT s.status::text AS status FROM "ReceiptScan" s JOIN "Group" g ON g.id = s."groupId"
          WHERE s.id = ${scanId} AND s."groupId" = ${groupId} AND g."deleteAt" IS NULL
          FOR UPDATE OF s
        `
        : await tx.$queryRaw<{ status: string }[]>`
          SELECT 'READY' AS status FROM "ExpenseReceipt" r JOIN "Expense" e ON e.id = r."expenseId"
          JOIN "Group" g ON g.id = e."groupId"
          WHERE r."expenseId" = ${expenseId} AND e."groupId" = ${groupId} AND e."trashedAt" IS NULL AND g."deleteAt" IS NULL
          FOR UPDATE OF e
        `
    if (!parent) throw new TRPCError({ code: 'NOT_FOUND' })
    if (
      parent.status !== 'READY' &&
      parent.status !== 'FAILED' &&
      parent.status !== 'CANCELLED'
    )
      throw new TRPCError({ code: 'CONFLICT' })

    const [existing] = await tx.$queryRaw<
      (Translation & { id: string; active: boolean })[]
    >`
      SELECT id, status::text AS status, "targetLocale", result, "queuedAt",
             COALESCE(status = 'CANCELLED' AND "leaseUntil" > CURRENT_TIMESTAMP, false) AS cancelling,
             status = 'QUEUED' OR
               (status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" IS NOT NULL AND "leaseUntil" > CURRENT_TIMESTAMP) AS active
      FROM "ReceiptTranslationJob"
      WHERE "groupId" = ${groupId} AND "targetLocale" = ${targetLocale}
        AND ("scanId" = ${scanId} OR "expenseId" = ${expenseId})
    `
    if (existing?.active) {
      const { status, result, queuedAt, cancelling } = existing
      return { status, targetLocale, result, queuedAt, cancelling }
    }

    const [counts] = await tx.$queryRaw<{ instance: number; group: number }[]>`
      SELECT count(*)::int AS instance, count(*) FILTER (WHERE j."groupId" = ${groupId})::int AS "group"
      FROM "ReceiptTranslationJob" j JOIN "Group" g ON g.id = j."groupId"
      WHERE (j.status = 'QUEUED' OR (j.status = 'RUNNING' AND j."leaseUntil" > CURRENT_TIMESTAMP))
        AND g."deleteAt" IS NULL
    `
    if (counts.instance >= 30 || counts.group >= 5)
      throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })

    const itemNames = JSON.stringify([...new Set(names)])
    const [queued] = existing
      ? await tx.$queryRaw<{ queuedAt: Date }[]>`
        UPDATE "ReceiptTranslationJob" SET status = 'QUEUED', "queuedAt" = CURRENT_TIMESTAMP,
          "leaseUntil" = NULL, names = ${itemNames}::jsonb WHERE id = ${existing.id}
        RETURNING "queuedAt"
      `
      : await tx.$queryRaw<{ queuedAt: Date }[]>`
        INSERT INTO "ReceiptTranslationJob" (id, "groupId", "scanId", "expenseId", "targetLocale", names)
        VALUES (${randomUUID()}, ${groupId}, ${scanId}, ${expenseId}, ${targetLocale}, ${itemNames}::jsonb)
        RETURNING "queuedAt"
      `
    return {
      status: 'QUEUED',
      targetLocale,
      result: existing?.result ?? null,
      queuedAt: queued.queuedAt,
      cancelling: false,
    }
  })
}

export async function cancelReceiptTranslation({
  groupId,
  source,
  targetLocale,
  queuedAt,
}: Source & { targetLocale: Locale; queuedAt: Date }) {
  const updated = await prisma.$executeRaw`
    UPDATE "ReceiptTranslationJob" j SET status = 'CANCELLED'
    FROM "Group" g
    WHERE j."groupId" = ${groupId} AND g.id = j."groupId" AND g."deleteAt" IS NULL
      AND (j."scanId" = ${source.type === 'scan' ? source.id : null}
        OR j."expenseId" = ${source.type === 'expense' ? source.id : null})
      AND j."targetLocale" = ${targetLocale} AND j."queuedAt" = ${queuedAt}
      AND j.status IN ('QUEUED', 'RUNNING')
  `
  if (!updated) throw new TRPCError({ code: 'CONFLICT' })
}

export async function claimReceiptTranslation() {
  const [pending] = await prisma.$queryRaw<{ available: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "ReceiptTranslationJob" j JOIN "Group" g ON g.id = j."groupId"
      WHERE g."deleteAt" IS NULL AND (j.status = 'QUEUED'
        OR (j.status = 'RUNNING' AND (j."leaseUntil" IS NULL OR j."leaseUntil" <= CURRENT_TIMESTAMP)))
    ) AS available
  `
  if (!pending.available) return null
  return prisma.$transaction(async (tx) => {
    await lockReceiptQueue(tx)
    // An expired lease can belong to a worker that stopped before saving its
    // result. Preserve the previous translation and wait for an explicit retry.
    await tx.$executeRaw`
      UPDATE "ReceiptTranslationJob" SET status = 'FAILED', "leaseUntil" = NULL
      WHERE status = 'RUNNING' AND ("leaseUntil" IS NULL OR "leaseUntil" <= CURRENT_TIMESTAMP)
    `
    const [job] = await tx.$queryRaw<ClaimedTranslation[]>`
      UPDATE "ReceiptTranslationJob" job SET status = 'RUNNING',
        "leaseUntil" = CURRENT_TIMESTAMP + make_interval(secs => ${env.OLLAMA_RECEIPT_TIMEOUT_SECONDS + 60}::double precision)
      WHERE job.id = (
        SELECT j.id FROM "ReceiptTranslationJob" j JOIN "Group" g ON g.id = j."groupId"
        LEFT JOIN "ReceiptScan" s ON s.id = j."scanId"
        WHERE g."deleteAt" IS NULL AND (j."scanId" IS NULL OR s.status IN ('READY', 'FAILED', 'CANCELLED'))
          AND (j."expenseId" IS NULL OR EXISTS (SELECT 1 FROM "Expense" e WHERE e.id = j."expenseId" AND e."trashedAt" IS NULL))
          AND j.status = 'QUEUED'
          AND NOT EXISTS (SELECT 1 FROM "ReceiptScan" WHERE status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" > CURRENT_TIMESTAMP)
          AND NOT EXISTS (SELECT 1 FROM "ReceiptTranslationJob" WHERE status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" > CURRENT_TIMESTAMP)
        ORDER BY j."queuedAt", j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
      )
      RETURNING job.id, job."groupId", job."targetLocale", job.names, job."leaseUntil",
        COALESCE(
          (SELECT s."ocrText" FROM "ReceiptScan" s WHERE s.id = job."scanId"),
          (SELECT d."ocrText" FROM "ExpenseDocument" d WHERE d."expenseId" = job."expenseId"
            AND d."ocrText" IS NOT NULL ORDER BY d.id LIMIT 1)
        ) AS "ocrText"
    `
    return job ?? null
  })
}

export async function isReceiptTranslationRunning(job: ClaimedTranslation) {
  const [row] = await prisma.$queryRaw<{ running: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "ReceiptTranslationJob"
      WHERE id = ${job.id} AND status = 'RUNNING' AND "leaseUntil" = ${job.leaseUntil}) AS running
  `
  return row.running
}

export function finishReceiptTranslation(
  job: ClaimedTranslation,
  items: ReceiptTranslationItem[] | null,
) {
  const result = items ? JSON.stringify(items) : null
  return prisma.$executeRaw`
    UPDATE "ReceiptTranslationJob"
    SET status = CASE WHEN status = 'CANCELLED' THEN status ELSE ${items ? 'READY' : 'FAILED'}::"ReceiptScanStatus" END,
      "leaseUntil" = NULL,
      result = CASE WHEN status = 'CANCELLED' THEN result ELSE COALESCE(${result}::jsonb, result) END
    WHERE id = ${job.id} AND status IN ('RUNNING', 'CANCELLED') AND "leaseUntil" = ${job.leaseUntil}
  `
}

export async function moveReceiptTranslations(
  tx: Prisma.TransactionClient,
  {
    groupId,
    scanId,
    expenseId,
    targetLocale,
    automatic,
  }: {
    groupId: string
    scanId: string
    expenseId: string
    targetLocale: Locale | null
    automatic?: ReceiptTranslationItem[]
  },
) {
  await tx.$executeRaw`
    UPDATE "ReceiptTranslationJob" SET "scanId" = NULL, "expenseId" = ${expenseId}
    WHERE "groupId" = ${groupId} AND "scanId" = ${scanId}
  `
  if (!targetLocale || !automatic?.length) return
  const names = JSON.stringify(automatic.map(({ name }) => name))
  const result = JSON.stringify(automatic)
  await tx.$executeRaw`
    INSERT INTO "ReceiptTranslationJob" (id, "groupId", "expenseId", "targetLocale", names, result, status, "queuedAt")
    VALUES (${randomUUID()}, ${groupId}, ${expenseId}, ${targetLocale},
      ${names}::jsonb, ${result}::jsonb,
      'READY', (SELECT "queuedAt" FROM "ReceiptScan" WHERE id = ${scanId}))
    ON CONFLICT ("expenseId", "targetLocale") DO UPDATE SET result = COALESCE("ReceiptTranslationJob".result, EXCLUDED.result)
  `
}
