import { linkAccountParticipant } from '@/lib/account-membership'
import { getGroup } from '@/lib/api'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { prisma } from '@/lib/prisma'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

export const getGroupProcedure = baseProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ ctx, input: { groupId } }) => {
    const group = await getGroup(groupId)
    const memberships = group
      ? await prisma.accountMembership.findMany({
          where: { groupId },
          select: { accountId: true, participantId: true },
        })
      : []
    const protectedIds = new Set(
      memberships.map(({ participantId }) => participantId),
    )
    return {
      group: group && {
        ...group,
        participants: group.participants.map((participant) => ({
          ...participant,
          accountProtected: protectedIds.has(participant.id),
        })),
        viewerUsername: ctx.account?.username ?? null,
        viewerParticipantId:
          memberships.find(({ accountId }) => accountId === ctx.account?.id)
            ?.participantId ?? null,
      },
    }
  })

export const joinGroupProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().refine(isDocumentGroupId),
      name: z.string().trim().min(2).max(50),
    }),
  )
  .mutation(async ({ ctx, input }) => {
    if (!ctx.account) throw new TRPCError({ code: 'UNAUTHORIZED' })
    return linkAccountParticipant({ ...input, accountId: ctx.account.id })
  })
