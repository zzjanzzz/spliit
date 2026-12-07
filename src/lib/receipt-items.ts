import {
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_MINOR_UNITS,
  MAX_RECEIPT_WEIGHT,
  splitReceiptItems,
} from '@/lib/receipt-split'
import { z } from 'zod'

export const receiptItemsSchema = z
  .array(
    z
      .strictObject({
        name: z.string().trim().min(1).max(200),
        amount: z
          .number()
          .int()
          .min(-MAX_RECEIPT_MINOR_UNITS)
          .max(MAX_RECEIPT_MINOR_UNITS),
        participants: z
          .array(z.string().min(1).max(64))
          .min(1)
          .max(100)
          .refine((ids) => ids.length === new Set(ids).size),
        weights: z
          .record(
            z.string().min(1).max(64),
            z.number().int().min(1).max(MAX_RECEIPT_WEIGHT),
          )
          .optional(),
        fixedShares: z
          .record(
            z.string().min(1).max(64),
            z
              .number()
              .int()
              .min(-MAX_RECEIPT_MINOR_UNITS)
              .max(MAX_RECEIPT_MINOR_UNITS),
          )
          .optional(),
      })
      .refine(
        ({ weights, participants }) =>
          weights == null ||
          Object.keys(weights).every((id) => participants.includes(id)),
        {
          path: ['weights'],
          message: 'Weights must belong to participants sharing this item.',
        },
      )
      .refine(
        ({ amount, participants, fixedShares, weights }) => {
          if (!fixedShares) return true
          const shares = Object.values(fixedShares)
          return (
            !weights &&
            shares.length === participants.length &&
            participants.every((id) => Object.hasOwn(fixedShares, id)) &&
            shares.every(
              (share) => share === 0 || Math.sign(share) === Math.sign(amount),
            ) &&
            shares.reduce((sum, share) => sum + share, 0) === amount
          )
        },
        {
          path: ['fixedShares'],
          message: 'Fixed shares must match the participants and item total.',
        },
      ),
  )
  .min(1)
  .max(MAX_RECEIPT_ITEMS)

export type SavedReceiptItems = z.output<typeof receiptItemsSchema>

export function getReceiptAllocation(
  items: SavedReceiptItems,
  participantIds: string[],
) {
  const allowed = new Set(participantIds)
  if (
    items.some(({ participants }) =>
      participants.some((id) => !allowed.has(id)),
    )
  )
    return null
  const amount = items.reduce((total, item) => total + item.amount, 0)
  const totals = splitReceiptItems(items)
  if (
    amount <= 0 ||
    amount > MAX_RECEIPT_MINOR_UNITS ||
    Array.from(totals.values()).some((share) => share < 0)
  )
    return null
  const paidFor = Array.from(totals, ([participant, shares]) => ({
    participant,
    shares,
  })).filter(({ shares }) => shares > 0)
  return { amount, paidFor }
}

export function matchesReceiptAllocation(
  allocation: NonNullable<ReturnType<typeof getReceiptAllocation>>,
  expense: {
    amount: number
    splitMode: string
    paidFor: { participant: string; shares: number }[]
  },
) {
  return (
    expense.splitMode === 'BY_AMOUNT' &&
    expense.amount === allocation.amount &&
    expense.paidFor.length === allocation.paidFor.length &&
    allocation.paidFor.every(({ participant, shares }) =>
      expense.paidFor.some(
        (item) => item.participant === participant && item.shares === shares,
      ),
    )
  )
}
