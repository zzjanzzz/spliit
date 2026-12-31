import type { Prisma } from '@/generated/prisma/client'
import { GROUP_EXPENSE_WRITES_PER_HOUR } from '@/lib/bulk-split'
import { prisma } from '@/lib/prisma'
import { TRPCError } from '@trpc/server'

const quotas = {
  adminSignin: { group: 8, instance: 30 },
  accountSignin: { group: 15, instance: 300 },
  groups: { group: 0, instance: 100 },
  uploads: { group: 50, instance: 300 },
  scans: { group: 10, instance: 60 },
  translations: { group: 12, instance: 40 },
  exports: { group: 12, instance: 120 },
  categories: { group: 40, instance: 200 },
  expenseWrites: { group: GROUP_EXPENSE_WRITES_PER_HOUR, instance: 3000 },
  expenseComments: { group: 120, instance: 3000 },
  offlineHistory: { group: 180, instance: 2400 },
} as const

async function takeUsage(
  tx: Prisma.TransactionClient,
  bucket: keyof typeof quotas,
  scope?: string,
  count = 1,
) {
  const window = new Date()
  window.setUTCMinutes(0, 0, 0)
  const { group, instance } = quotas[bucket]
  const increment = (key: string, limit: number) => tx.$executeRaw`
    INSERT INTO "SecurityUsage" (bucket, scope, "window", count)
    VALUES (${bucket}, ${key}, ${window}, ${count})
    ON CONFLICT (bucket, scope, "window") DO UPDATE SET count = "SecurityUsage".count + EXCLUDED.count
    WHERE "SecurityUsage".count + EXCLUDED.count <= ${limit}
  `
  if (scope && group && !(await increment(`group:${scope}`, group)))
    return false
  return !!(await increment('instance', instance))
}

export async function requireExpenseWrite(
  tx: Prisma.TransactionClient,
  groupId: string,
  count = 1,
) {
  if (!(await takeUsage(tx, 'expenseWrites', groupId, count)))
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Expense write limit reached. Try again later.',
    })
}

export async function requireExpenseCommentWrite(
  tx: Prisma.TransactionClient,
  accountId: string,
) {
  if (!(await takeUsage(tx, 'expenseComments', accountId)))
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
}

export async function reserveUsage(
  bucket: keyof typeof quotas,
  scope?: string,
) {
  // An unsuccessful per-group reservation must not consume instance capacity.
  const exhausted = new Error('Rate limited')
  try {
    await prisma.$transaction(async (tx) => {
      if (!(await takeUsage(tx, bucket, scope))) throw exhausted
    })
    return true
  } catch (error) {
    if (error === exhausted) return false
    throw error
  }
}
