import { hasAdminSession } from '@/lib/admin-session'
import { getGroup, getGroupExpensesParticipants } from '@/lib/api'
import { prisma } from '@/lib/prisma'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

export const getGroupDetailsProcedure = baseProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ input: { groupId } }) => {
    const group = await getGroup(groupId)
    if (!group) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Group not found.',
      })
    }

    const participantsWithExpenses = await getGroupExpensesParticipants(groupId)
    const linked = await prisma.accountMembership.findFirst({
      where: { groupId },
      select: { participantId: true },
    })
    return {
      group,
      participantsWithExpenses,
      canDelete: !linked || (await hasAdminSession()),
    }
  })
