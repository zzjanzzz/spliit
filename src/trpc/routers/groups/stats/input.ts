import { z } from 'zod'

export const statsInput = z
  .object({
    groupId: z.string().min(1).max(64),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    message: 'The start date must be on or before the end date.',
    path: ['to'],
  })

export const chartMonth = z
  .string()
  .regex(/^(?:\d{4}|[+-]\d{6})-(?:0[1-9]|1[0-2])$/)
