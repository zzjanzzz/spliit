import { locales } from '@/i18n/request'
import { getGroup } from '@/lib/api'
import { documentImageExists } from '@/lib/expense-document-storage'
import {
  isDocumentFileId,
  isDocumentGroupId,
  MAX_DOCUMENT_SIDE,
} from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { prisma } from '@/lib/prisma'
import { getReceiptAllocation, receiptItemsSchema } from '@/lib/receipt-items'
import {
  discardReceiptScan,
  enqueueReceiptScan,
  getReceiptScan,
  listReceiptScans,
  retryReceiptScan,
  saveReceiptDraft,
} from '@/lib/receipt-queue'
import { MAX_RECEIPT_ITEMS, MAX_RECEIPT_MINOR_UNITS } from '@/lib/receipt-split'
import { translateReceiptNames } from '@/lib/receipt-translation'
import { reserveUsage } from '@/lib/security-usage'
import { baseProcedure, createTRPCRouter } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

const receiptProcedure = baseProcedure.use(async ({ next }) => {
  if (!(await getRuntimeFeatureFlags()).enableReceiptExtract) {
    throw new TRPCError({ code: 'NOT_FOUND' })
  }
  return next()
})

const group = z.object({ groupId: z.string().refine(isDocumentGroupId) })
const job = group.extend({ id: z.string().refine(isDocumentFileId) })
const dimension = z.number().int().min(1).max(MAX_DOCUMENT_SIDE)
const translationSource = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('scan'),
    id: z.string().refine(isDocumentFileId),
  }),
  z.object({ type: z.literal('expense'), id: z.string().min(1).max(64) }),
])
let translatingReceipt = false

export const receiptsRouter = createTRPCRouter({
  list: receiptProcedure
    .input(group)
    .query(({ input }) => listReceiptScans(input.groupId)),
  get: receiptProcedure.input(job).query(({ input }) => getReceiptScan(input)),
  translate: receiptProcedure
    .input(
      group.extend({
        source: translationSource,
        targetLocale: z.enum(locales),
        names: z
          .array(z.string().trim().min(1).max(200))
          .min(1)
          .max(MAX_RECEIPT_ITEMS),
      }),
    )
    .mutation(async ({ input: { groupId, source, targetLocale, names } }) => {
      let ocrText: string | null
      if (source.type === 'scan') {
        const scan = await getReceiptScan({ groupId, id: source.id })
        if (scan.status !== 'READY' && scan.status !== 'FAILED') {
          throw new TRPCError({ code: 'CONFLICT' })
        }
        ocrText = scan.ocrText
      } else {
        const expense = await prisma.expense.findFirst({
          where: {
            id: source.id,
            groupId,
            group: { deleteAt: null },
            receipt: { isNot: null },
          },
          select: {
            documents: {
              where: { ocrText: { not: null } },
              orderBy: { id: 'asc' },
              take: 1,
              select: { ocrText: true },
            },
          },
        })
        if (!expense) throw new TRPCError({ code: 'NOT_FOUND' })
        ocrText = expense.documents[0]?.ocrText ?? null
      }
      if (translatingReceipt) throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
      translatingReceipt = true
      try {
        if (!(await reserveUsage('translations', groupId)))
          throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
        return await translateReceiptNames(names, targetLocale, ocrText)
      } finally {
        translatingReceipt = false
      }
    }),
  saveDraft: receiptProcedure
    .input(
      job.extend({
        items: z.union([receiptItemsSchema, z.tuple([])]),
        amount: z
          .number()
          .int()
          .positive()
          .max(MAX_RECEIPT_MINOR_UNITS)
          .nullish(),
      }),
    )
    .mutation(async ({ input }) => {
      const currentGroup = await getGroup(input.groupId)
      if (!currentGroup || currentGroup.deleteAt)
        throw new TRPCError({ code: 'NOT_FOUND' })
      let amount = input.amount
      if (input.items.length) {
        const allocation = getReceiptAllocation(
          input.items,
          currentGroup.participants.map(({ id }) => id),
        )
        if (!allocation) throw new TRPCError({ code: 'BAD_REQUEST' })
        amount = allocation.amount
      }
      return saveReceiptDraft({ ...input, amount })
    }),
  enqueue: receiptProcedure
    .input(
      job.extend({
        width: dimension,
        height: dimension,
        translationLocale: z.enum(locales).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      if (!(await documentImageExists(input.groupId, input.id))) {
        throw new TRPCError({ code: 'NOT_FOUND' })
      }
      if (!(await reserveUsage('scans', input.groupId)))
        throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
      await enqueueReceiptScan(input)
    }),
  retry: receiptProcedure
    .input(job.extend({ preserveImageDetail: z.boolean().optional() }))
    .mutation(async ({ input }) => {
      if (!(await reserveUsage('scans', input.groupId)))
        throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
      return retryReceiptScan(input)
    }),
  discard: receiptProcedure
    .input(job)
    .mutation(({ input }) => discardReceiptScan(input)),
})
