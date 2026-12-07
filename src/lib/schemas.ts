import { RecurrenceRule, SplitMode } from '@/generated/prisma/browser'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import Decimal from 'decimal.js'
import * as z from 'zod'

export const GROUP_INFORMATION_MAX = 10_000
export const EXPENSE_COMMENT_MAX = 2000
export const EXPENSE_NOTES_MAX = 5_000
const MAX_STORED_SHARE = 2_147_483_647

export const groupFormSchema = z
  .object({
    name: z.string().min(2, 'min2').max(50, 'max50'),
    information: z.string().max(GROUP_INFORMATION_MAX, 'max10000').optional(),
    currency: z.string().min(1, 'min1').max(5, 'max5'),
    currencyCode: z.union([z.string().length(3).nullish(), z.literal('')]), // ISO-4217 currency code
    participants: z
      .array(
        z.object({
          id: z.string().max(64).optional(),
          name: z.string().min(2, 'min2').max(50, 'max50'),
        }),
      )
      .min(1)
      .max(100),
  })
  .superRefine(({ participants }, ctx) => {
    participants.forEach((participant, i) => {
      participants.slice(0, i).forEach((otherParticipant) => {
        if (otherParticipant.name === participant.name) {
          ctx.addIssue({
            code: 'custom',
            message: 'duplicateParticipantName',
            path: ['participants', i, 'name'],
          })
        }
      })
    })
  })

export type GroupFormValues = z.infer<typeof groupFormSchema>

const inputCoercedToNumber = z.union([
  z.number(),
  z.string().transform((value, ctx) => {
    const valueAsNumber = Number(value)
    if (!Number.isFinite(valueAsNumber))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'invalidNumber',
      })
    return valueAsNumber
  }),
])

export const expenseFormSchema = z
  .object({
    expenseDate: z.coerce.date(),
    title: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'titleRequired' : undefined,
      })
      .min(2, 'min2')
      .max(200, 'max200'),
    category: z.coerce.number().default(0),
    amount: z
      .union(
        [
          z.number(),
          z.string().transform((value, ctx) => {
            const valueAsNumber = Number(value)
            if (!Number.isFinite(valueAsNumber))
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'invalidNumber',
              })
            return valueAsNumber
          }),
        ],
        {
          error: (issue) =>
            issue.input === undefined ? 'amountRequired' : undefined,
        },
      )
      .refine((amount) => amount != 0, 'amountNotZero')
      .refine(
        (amount) => Math.abs(amount) <= 10_000_000_00,
        'amountTenMillion',
      ),
    originalAmount: z
      .union([
        z.literal('').transform(() => undefined),
        inputCoercedToNumber
          .refine((amount) => amount != 0, 'amountNotZero')
          .refine(
            (amount) => Math.abs(amount) <= 10_000_000_00,
            'amountTenMillion',
          ),
      ])
      .optional(),
    originalCurrency: z.union([z.string().length(3).nullish(), z.literal('')]),
    conversionRate: z
      .union([
        z.literal('').transform(() => undefined),
        inputCoercedToNumber.refine((amount) => amount > 0, 'ratePositive'),
      ])
      .optional(),
    paidBy: z.string({
      error: (issue) =>
        issue.input === undefined ? 'paidByRequired' : undefined,
    }),
    paidFor: z
      .array(
        z.object({
          participant: z.string().max(64),
          originalAmount: z.string().optional(), // For converting shares by amounts in original currency, not saved.
          shares: z.union([
            z.number(),
            z.string().transform((value, ctx) => {
              const normalizedValue = value.replace(/,/g, '.')
              const valueAsNumber = Number(normalizedValue)
              if (!Number.isFinite(valueAsNumber))
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: 'invalidNumber',
                })
              return value
            }),
          ]),
        }),
      )
      .min(1, 'paidForMin1')
      .max(100)
      .superRefine((paidFor, ctx) => {
        const participants = new Set<string>()
        for (const { participant } of paidFor) {
          if (participants.has(participant))
            ctx.addIssue({ code: 'custom', message: 'invalidNumber' })
          participants.add(participant)
        }
      }),
    splitMode: z.enum(SplitMode).default('EVENLY'),
    saveDefaultSplittingOptions: z.boolean(),
    isReimbursement: z.boolean(),
    documents: z
      .array(
        z.object({
          id: z.string().max(64),
          url: z
            .string()
            .max(2000)
            .refine(
              (url) =>
                !!parseDocumentUrl(url) ||
                z.url({ protocol: /^https?$/ }).safeParse(url).success,
            ),
          width: z.number().int().min(1),
          height: z.number().int().min(1),
        }),
      )
      .max(100)
      .default([]),
    notes: z.string().max(EXPENSE_NOTES_MAX, 'max5000').optional(),
    recurrenceRule: z.enum(RecurrenceRule).default('NONE'),
  })
  .transform((expense) => ({
    ...expense,
    paidFor: expense.paidFor.map((paidFor) => {
      const { shares } = paidFor
      const value =
        typeof shares === 'string' ? Number(shares.replace(/,/g, '.')) : shares
      return {
        ...paidFor,
        shares:
          typeof shares === 'string' && expense.splitMode !== 'BY_AMOUNT'
            ? Math.round(value * 100)
            : value,
      }
    }),
  }))
  .superRefine((expense, ctx) => {
    const { paidFor, splitMode } = expense
    if (paidFor.some(({ shares }) => shares <= 0))
      ctx.addIssue({
        code: 'custom',
        message: 'noZeroShares',
        path: ['paidFor'],
      })

    if (
      splitMode !== 'BY_AMOUNT' &&
      paidFor.some(
        ({ shares }) => !Number.isInteger(shares) || shares > MAX_STORED_SHARE,
      )
    )
      ctx.addIssue({
        code: 'custom',
        message: 'invalidNumber',
        path: ['paidFor'],
      })

    if (splitMode === 'BY_AMOUNT') {
      // The form still holds decimal currency values at this point. Its
      // submit handler converts them to minor units before calling the API.
      const sum = paidFor.reduce(
        (total, { shares }) => total.add(shares),
        new Decimal(0),
      )
      if (!sum.equals(expense.amount))
        ctx.addIssue({
          code: 'custom',
          message: 'amountSum',
          path: ['paidFor'],
        })
    }
    if (
      splitMode === 'BY_PERCENTAGE' &&
      paidFor.reduce((sum, { shares }) => sum + shares, 0) !== 10_000
    )
      ctx.addIssue({
        code: 'custom',
        message: 'percentageSum',
        path: ['paidFor'],
      })
  })

export const expenseSubmissionSchema = expenseFormSchema.superRefine(
  (expense, ctx) => {
    for (const field of ['amount', 'originalAmount'] as const) {
      const value = expense[field]
      if (value !== undefined && !Number.isInteger(value))
        ctx.addIssue({
          code: 'custom',
          message: 'invalidNumber',
          path: [field],
        })
    }
    if (
      expense.splitMode === 'BY_AMOUNT' &&
      expense.paidFor.some(
        ({ shares }) => !Number.isInteger(shares) || shares > MAX_STORED_SHARE,
      )
    )
      ctx.addIssue({
        code: 'custom',
        message: 'invalidNumber',
        path: ['paidFor'],
      })
  },
)

export type ExpenseFormValues = z.output<typeof expenseFormSchema>
// Raw form input type (before zod transforms/coercions). react-hook-form
// operates on these values; the resolver produces ExpenseFormValues on submit.
export type ExpenseFormInput = z.input<typeof expenseFormSchema>

export type SplittingOptions = {
  // Used for saving default splitting options in localStorage
  splitMode: SplitMode
  paidFor: ExpenseFormValues['paidFor'] | null
}
