import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { TRPCError } from '@trpc/server'

export type GroupActor = {
  accountId?: string
  participantId?: string
}

export function participantNameKey(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

// Membership and participant changes take the exclusive lock. Expense writes
// hold a shared lock while they check payer and actor permissions and commit.
export async function lockGroupMemberships(
  tx: Prisma.TransactionClient,
  groupId: string,
  exclusive = false,
) {
  const rows = exclusive
    ? await tx.$queryRaw<{ deleteAt: Date | null }[]>`
        SELECT "deleteAt" FROM "Group" WHERE id = ${groupId} FOR UPDATE
      `
    : await tx.$queryRaw<{ deleteAt: Date | null }[]>`
        SELECT "deleteAt" FROM "Group" WHERE id = ${groupId} FOR SHARE
      `
  return rows[0]
}

export function accountRequired(): never {
  throw new TRPCError({
    code: 'FORBIDDEN',
    message: 'This participant is protected. Sign in with the linked account.',
  })
}

export async function authorizeGroupActor(
  tx: Prisma.TransactionClient,
  groupId: string,
  { accountId, participantId }: GroupActor,
  payers: string[] = [],
) {
  const subjects = participantId ? [...payers, participantId] : payers
  if (!subjects.length && !accountId) return undefined
  const memberships = await tx.accountMembership.findMany({
    where: {
      groupId,
      OR: [
        { participantId: { in: subjects } },
        ...(accountId ? [{ accountId }] : []),
      ],
    },
    select: { accountId: true, participantId: true },
  })
  if (
    memberships.some(
      (member) =>
        member.accountId !== accountId &&
        subjects.includes(member.participantId),
    )
  )
    accountRequired()

  const own = memberships.find((member) => member.accountId === accountId)
  if (own) return own.participantId
  if (
    participantId &&
    (await tx.participant.findUnique({
      where: { id: participantId, groupId },
      select: { id: true },
    }))
  )
    return participantId
}

export async function expensePayerId(
  tx: Prisma.TransactionClient,
  groupId: string,
  expenseId: string,
) {
  const expense = await tx.expense.findUnique({
    where: { id: expenseId, groupId },
    select: { paidById: true },
  })
  return expense?.paidById
}

export function linkAccountParticipant({
  accountId,
  groupId,
  participantId,
  name,
}: {
  accountId: string
  groupId: string
  participantId?: string
  name?: string
}) {
  return prisma.$transaction(async (tx) => {
    const group = await lockGroupMemberships(tx, groupId, true)
    if (!group || group.deleteAt) return 'unavailable'
    const participants = await tx.participant.findMany({
      where: { groupId },
      select: {
        id: true,
        name: true,
        membership: { select: { accountId: true } },
      },
    })
    const existing = participants.find(
      ({ membership }) => membership?.accountId === accountId,
    )
    if (existing)
      return !participantId || existing.id === participantId
        ? 'linked'
        : 'conflict'
    const participant = participants.find(({ id }) => id === participantId)
    if (participantId && (!participant || participant.membership))
      return 'conflict'
    const displayName = participant?.name ?? name?.trim()
    if (!displayName || displayName.length < 2 || displayName.length > 50)
      return 'invalid'
    const key = participantNameKey(displayName)
    if (
      participants.some(
        ({ id, name }) =>
          id !== participantId && participantNameKey(name) === key,
      )
    )
      return 'conflict'
    if (!participant && participants.length >= 100) return 'full'

    const id = participant?.id ?? randomId()
    if (!participant)
      await tx.participant.create({ data: { id, groupId, name: displayName } })
    await tx.accountMembership.create({
      data: { accountId, groupId, participantId: id },
    })
    return 'linked'
  })
}
