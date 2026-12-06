import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'

const quotas = {
  adminSignin: { group: 0, instance: 30 },
  groups: { group: 0, instance: 100 },
  uploads: { group: 50, instance: 300 },
  scans: { group: 10, instance: 60 },
  translations: { group: 12, instance: 40 },
  exports: { group: 12, instance: 120 },
  categories: { group: 40, instance: 200 },
} as const

export async function reserveUsage(
  bucket: keyof typeof quotas,
  groupId?: string,
) {
  const window = new Date()
  window.setUTCMinutes(0, 0, 0)
  const { group, instance } = quotas[bucket]
  const increment = (
    tx: Prisma.TransactionClient,
    key: string,
    limit: number,
  ) => tx.$executeRaw`
    INSERT INTO "SecurityUsage" (bucket, scope, "window", count)
    VALUES (${bucket}, ${key}, ${window}, 1)
    ON CONFLICT (bucket, scope, "window") DO UPDATE SET count = "SecurityUsage".count + 1
    WHERE "SecurityUsage".count < ${limit}
  `
  // An unsuccessful per-group reservation must not consume instance capacity.
  const exhausted = new Error('Rate limited')
  try {
    await prisma.$transaction(async (tx) => {
      if (groupId && group && !(await increment(tx, `group:${groupId}`, group)))
        throw exhausted
      if (!(await increment(tx, 'instance', instance))) throw exhausted
    })
    return true
  } catch (error) {
    if (error === exhausted) return false
    throw error
  }
}
