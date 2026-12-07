import { getAccount } from '@/lib/account-session'
import { createExpense } from '@/lib/api'
import { DocumentUnavailable } from '@/lib/document-access'
import { documentImageExists } from '@/lib/expense-document-storage'
import {
  isDocumentGroupId,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_SIDE,
  parseDocumentUrl,
} from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { availableGroup } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { enqueueReceiptScan } from '@/lib/receipt-queue'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'
import { EXPENSE_NOTES_MAX, expenseSubmissionSchema } from '@/lib/schemas'
import { reserveUsage } from '@/lib/security-usage'
import { getCurrencyFromGroup } from '@/lib/utils'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

const groupSelect = {
  id: true,
  name: true,
  currency: true,
  currencyCode: true,
  participants: {
    select: { id: true, name: true },
    orderBy: { name: 'asc' } as const,
  },
}

const dimension = z.number().int().min(1).max(MAX_DOCUMENT_SIDE)
const documentSchema = z.object({
  url: z
    .string()
    .max(200)
    .refine((value) => parseDocumentUrl(value) !== null),
  width: dimension,
  height: dimension,
})
const participantId = z.string().min(1).max(64)
const submissionSchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.uuid(),
    kind: z.literal('expense'),
    document: documentSchema.optional(),
    expense: z.object({
      title: z.string().trim().min(2).max(200),
      amount: z.number().int().min(1).max(1_000_000_000),
      date: z.iso.date(),
      currencyCode: z.string().max(3),
      currencySymbol: z.string().max(10),
      decimalDigits: z.number().int().min(0).max(4),
      paidBy: participantId,
      paidFor: z
        .array(
          z.object({
            participant: participantId,
            shares: z.number().int().min(1).max(1_000_000_000),
          }),
        )
        .min(1)
        .max(100),
      splitMode: z.enum(['EVENLY', 'BY_SHARES', 'BY_AMOUNT', 'BY_PERCENTAGE']),
      notes: z.string().max(EXPENSE_NOTES_MAX).optional(),
    }),
  }),
  z.object({
    id: z.uuid(),
    kind: z.literal('receipt'),
    document: documentSchema,
  }),
])

function json(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

type RouteContext = { params: Promise<{ groupId: string }> }
const MAX_OFFLINE_TRANSACTIONS = 1_000

export async function GET(request: Request, { params }: RouteContext) {
  const { groupId } = await params
  if (!isDocumentGroupId(groupId)) return json({ error: 'group' }, 404)

  const [group, flags] = await Promise.all([
    prisma.group.findUnique({
      where: { id: groupId },
      select: { ...groupSelect, deleteAt: true },
    }),
    getRuntimeFeatureFlags(),
  ])
  if (!group || (group.deleteAt && group.deleteAt <= new Date()))
    return json({ error: 'groupUnavailable' }, 410)
  if (group.deleteAt) return json({ error: 'group' }, 404)
  const { code, symbol, decimal_digits } = getCurrencyFromGroup(group)
  let history
  if (new URL(request.url).searchParams.get('history') === '1') {
    if (!(await reserveUsage('offlineHistory', groupId)))
      return json({ error: 'busy' }, 429)
    const syncedAt = Date.now()
    const transactions = await prisma.expense.findMany({
      where: { groupId, trashedAt: null, group: { deleteAt: null } },
      select: {
        id: true,
        title: true,
        amount: true,
        expenseDate: true,
        isReimbursement: true,
        paidBy: { select: { name: true } },
      },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_OFFLINE_TRANSACTIONS + 1,
    })
    history = {
      syncedAt,
      currencyCode: code,
      currencySymbol: symbol,
      decimalDigits: decimal_digits,
      transactions: transactions.slice(0, MAX_OFFLINE_TRANSACTIONS),
      hasOlder: transactions.length > MAX_OFFLINE_TRANSACTIONS,
    }
  }
  return json({
    id: group.id,
    name: group.name,
    participants: group.participants,
    currencyCode: code,
    currencySymbol: symbol,
    decimalDigits: decimal_digits,
    documents: flags.enableExpenseDocuments,
    receipts: flags.enableReceiptExtract,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    maxDocumentSide: MAX_DOCUMENT_SIDE,
    history,
  })
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!isSameOriginWrite(request)) return json({ error: 'access' }, 403)
  const { groupId } = await params
  if (!isDocumentGroupId(groupId)) return json({ error: 'group' }, 404)
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return json({ error: 'invalid' }, 415)

  const body = await readLimitedHttpRequest(request, 32 * 1024)
  if (body instanceof Response) return body
  if (!body) return json({ error: 'invalid' }, 413)
  let input: unknown
  try {
    input = JSON.parse(body.toString('utf8'))
  } catch {
    return json({ error: 'invalid' }, 400)
  }
  const parsed = submissionSchema.safeParse(input)
  if (!parsed.success) return json({ error: 'invalid' }, 400)
  const submission = parsed.data
  const key = { groupId, id: submission.id }

  // Check for a committed replay before validating the current group settings
  // or looking for a photo that may have since been deleted.
  if (await prisma.offlineSubmission.findUnique({ where: { groupId_id: key } }))
    return json({ synced: true })

  const document = submission.document
  const image = document && parseDocumentUrl(document.url)
  if (document && image?.groupId !== groupId)
    return json({ error: 'invalid' }, 400)

  if (document) {
    const flags = await getRuntimeFeatureFlags()
    if (
      !flags.enableExpenseDocuments ||
      (submission.kind === 'receipt' && !flags.enableReceiptExtract)
    )
      return json({ error: 'disabled' }, 409)
  }

  if (submission.kind === 'receipt' && image) {
    if (!(await availableGroup(groupId, true)))
      return json({ error: 'group' }, 404)
    if (!(await documentImageExists(groupId, image.id)))
      return json({ error: 'upload' }, 409)
    if (!(await reserveUsage('scans', groupId)))
      return json({ error: 'busy' }, 429)
  }

  const account = submission.kind === 'expense' ? await getAccount() : null
  try {
    return await prisma.$transaction(async (tx) => {
      // Hold the group against deletion and changes to its currency during
      // validation and creation. Keep the receipt and expense write paths in
      // this transaction with the idempotency record.
      const [active] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Group" WHERE id = ${groupId} AND "deleteAt" IS NULL FOR SHARE
      `
      if (!active) return json({ error: 'group' }, 404)

      const { count } = await tx.offlineSubmission.createMany({
        data: [key],
        skipDuplicates: true,
      })
      if (!count) return json({ synced: true })

      if (image && !(await documentImageExists(groupId, image.id)))
        throw new DocumentUnavailable()

      if (submission.kind === 'receipt') {
        if (!image) throw new OfflineInputError('invalid')
        try {
          await enqueueReceiptScan(
            {
              groupId,
              id: image.id,
              width: submission.document.width,
              height: submission.document.height,
            },
            tx,
          )
        } catch (error) {
          if (error instanceof TRPCError && error.code === 'NOT_FOUND')
            throw new DocumentUnavailable()
          throw error
        }
      } else {
        const expense = submission.expense
        const group = await tx.group.findUniqueOrThrow({
          where: { id: groupId },
          select: groupSelect,
        })
        const currency = getCurrencyFromGroup(group)
        if (
          expense.currencyCode !== currency.code ||
          expense.currencySymbol !== currency.symbol ||
          expense.decimalDigits !== currency.decimal_digits
        )
          throw new OfflineInputError('currency')

        const participants = new Set(group.participants.map(({ id }) => id))
        if (
          ![
            expense.paidBy,
            ...expense.paidFor.map(({ participant }) => participant),
          ].every((id) => participants.has(id))
        )
          throw new OfflineInputError('participants')

        const values = expenseSubmissionSchema.safeParse({
          expenseDate: expense.date,
          title: expense.title,
          amount: expense.amount,
          paidBy: expense.paidBy,
          paidFor: expense.paidFor,
          splitMode: expense.splitMode,
          notes: expense.notes,
          isReimbursement: false,
          saveDefaultSplittingOptions: false,
          documents: document && image ? [{ ...document, id: image.id }] : [],
        })
        if (!values.success) throw new OfflineInputError('invalid')
        await createExpense(values.data, groupId, {
          database: tx,
          accountId: account?.id,
        })
      }

      return json({ synced: true })
    })
  } catch (error) {
    if (error instanceof OfflineInputError)
      return json({ error: error.message }, 409)
    if (error instanceof DocumentUnavailable)
      return json({ error: 'upload' }, 409)
    if (error instanceof TRPCError && error.code === 'FORBIDDEN')
      return json({ error: 'account' }, 409)
    if (error instanceof TRPCError && error.code === 'TOO_MANY_REQUESTS')
      return json({ error: 'busy' }, 429)
    throw error
  }
}

class OfflineInputError extends Error {}
