import { getGroup } from '@/lib/api'
import { env } from '@/lib/env'
import { documentImageExists } from '@/lib/expense-document-storage'
import {
  isDocumentFileId,
  isDocumentGroupId,
  MAX_DOCUMENT_SIDE,
} from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { getReceiptAllocation, receiptItemsSchema } from '@/lib/receipt-items'
import {
  discardReceiptScan,
  enqueueReceiptScan,
  getReceiptScan,
  listReceiptScans,
  retryReceiptScan,
  saveReceiptDraft,
} from '@/lib/receipt-queue'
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

export const receiptsRouter = createTRPCRouter({
  list: receiptProcedure
    .input(group)
    .query(({ input }) => listReceiptScans(input.groupId)),
  get: receiptProcedure.input(job).query(({ input }) => getReceiptScan(input)),
  saveDraft: receiptProcedure
    .input(job.extend({ items: receiptItemsSchema }))
    .mutation(async ({ input }) => {
      const currentGroup = await getGroup(input.groupId)
      if (!currentGroup || currentGroup.deleteAt)
        throw new TRPCError({ code: 'NOT_FOUND' })
      if (
        !getReceiptAllocation(
          input.items,
          currentGroup.participants.map(({ id }) => id),
        )
      )
        throw new TRPCError({ code: 'BAD_REQUEST' })
      return saveReceiptDraft(input)
    }),
  enqueue: receiptProcedure
    .input(job.extend({ width: dimension, height: dimension }))
    .mutation(async ({ input }) => {
      if (!(await documentImageExists(input.groupId, input.id))) {
        throw new TRPCError({ code: 'NOT_FOUND' })
      }
      await enqueueReceiptScan({
        ...input,
        useOcr: Boolean(env.OLLAMA_RECEIPT_OCR_LANGUAGES),
      })
    }),
  retry: receiptProcedure
    .input(job.extend({ useOcr: z.boolean() }))
    .mutation(({ input }) =>
      retryReceiptScan({
        ...input,
        useOcr: input.useOcr && Boolean(env.OLLAMA_RECEIPT_OCR_LANGUAGES),
      }),
    ),
  discard: receiptProcedure
    .input(job)
    .mutation(({ input }) => discardReceiptScan(input)),
})
