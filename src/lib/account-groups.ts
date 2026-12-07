import 'server-only'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'

export type AccountGroup = {
  id: string
  name: string
  participantId: string
  participantName: string
}

export async function getAccountGroups(
  accountId: string,
): Promise<AccountGroup[]> {
  const memberships = await prisma.accountMembership.findMany({
    where: { accountId, participant: { group: availableGroupWhere() } },
    orderBy: { participant: { group: { name: 'asc' } } },
    select: {
      participant: {
        select: {
          id: true,
          name: true,
          group: { select: { id: true, name: true } },
        },
      },
    },
  })
  return memberships.map(({ participant }) => ({
    ...participant.group,
    participantId: participant.id,
    participantName: participant.name,
  }))
}
