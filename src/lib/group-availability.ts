import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'

export function availableGroupWhere() {
  return {
    OR: [{ deleteAt: null }, { deleteAt: { gt: new Date() } }],
  } satisfies Prisma.GroupWhereInput
}

export function availableGroup(
  groupId: string,
  activeOnly = false,
  database: Prisma.TransactionClient = prisma,
) {
  return database.group.findFirst({
    where: {
      id: groupId,
      ...(activeOnly ? { deleteAt: null } : availableGroupWhere()),
    },
    select: { id: true },
  })
}
