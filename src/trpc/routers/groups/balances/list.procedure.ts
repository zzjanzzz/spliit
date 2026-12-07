import { getGroupExpenses } from '@/lib/api'
import {
  getBalances,
  getPublicBalances,
  getSuggestedReimbursements,
} from '@/lib/balances'
import { prisma } from '@/lib/prisma'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const listGroupBalancesProcedure = baseProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ input: { groupId } }) => {
    const expenses = await getGroupExpenses(groupId)
    const balances = getBalances(expenses)
    const reimbursements = getSuggestedReimbursements(balances)
    const publicBalances = getPublicBalances(reimbursements)

    const paymentAccounts = reimbursements.length
      ? await prisma.accountMembership.findMany({
          where: {
            groupId,
            participantId: { in: reimbursements.map(({ to }) => to) },
            account: { iban: { not: null } },
          },
          select: { participantId: true, account: { select: { iban: true } } },
        })
      : []
    const ibans = Object.fromEntries(
      paymentAccounts.map(({ participantId, account }) => [
        participantId,
        account.iban,
      ]),
    )
    return { balances: publicBalances, reimbursements, ibans }
  })
