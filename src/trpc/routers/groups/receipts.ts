import { locales } from '@/i18n/request'
import { lockGroupMemberships } from '@/lib/account-membership'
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
  cancelReceiptScan,
  discardReceiptScan,
  enqueueReceiptScan,
  getReceiptScan,
  listReceiptScans,
  retryReceiptScan,
  saveReceiptDraft,
} from '@/lib/receipt-queue'
import { MAX_RECEIPT_ITEMS, MAX_RECEIPT_MINOR_UNITS } from '@/lib/receipt-split'
import {
  cancelReceiptTranslation,
  enqueueReceiptTranslation,
  getReceiptTranslation,
} from '@/lib/receipt-translation-queue'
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
export const receiptsRouter = createTRPCRouter({
  list: receiptProcedure
    .input(group)
    .query(({ input }) => listReceiptScans(input.groupId)),
  get: receiptProcedure.input(job).query(({ input }) => getReceiptScan(input)),
  translation: receiptProcedure
    .input(
      group.extend({
        source: translationSource,
        targetLocale: z.enum(locales).optional(),
      }),
    )
    .query(({ input }) => getReceiptTranslation(input)),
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
    .mutation(({ input }) => enqueueReceiptTranslation(input)),
  cancelTranslation: receiptProcedure
    .input(
      group.extend({
        source: translationSource,
        targetLocale: z.enum(locales),
        queuedAt: z.date(),
      }),
    )
    .mutation(({ input }) => cancelReceiptTranslation(input)),
  cancelScan: receiptProcedure
    .input(job.extend({ queuedAt: z.date() }))
    .mutation(({ input }) => cancelReceiptScan(input)),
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
        wholeReceiptParticipants: z
          .array(z.string().min(1).max(64))
          .min(1)
          .max(100)
          .refine((ids) => ids.length === new Set(ids).size)
          .optional(),
      }),
    )
    .mutation(({ input }) =>
      prisma.$transaction(async (tx) => {
        const lockedGroup = await lockGroupMemberships(tx, input.groupId)
        if (!lockedGroup || lockedGroup.deleteAt)
          throw new TRPCError({ code: 'NOT_FOUND' })
        const currentGroup = await getGroup(input.groupId, tx)
        if (!currentGroup || currentGroup.deleteAt)
          throw new TRPCError({ code: 'NOT_FOUND' })
        const participantIds = currentGroup.participants.map(({ id }) => id)
        if (
          input.wholeReceiptParticipants &&
          (input.amount == null ||
            input.items.length > 0 ||
            input.wholeReceiptParticipants.some(
              (id) => !participantIds.includes(id),
            ))
        ) {
          throw new TRPCError({ code: 'BAD_REQUEST' })
        }
        let amount = input.amount
        if (input.items.length) {
          const allocation = getReceiptAllocation(input.items, participantIds)
          if (!allocation) throw new TRPCError({ code: 'BAD_REQUEST' })
          amount = allocation.amount
        }
        return saveReceiptDraft({ ...input, amount }, tx)
      }),
    ),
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
