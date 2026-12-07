import type { AccountGroup } from '@/lib/account-groups'
import { MAX_GROUPS_PER_QUERY } from '@/lib/group-query-limits'
import { trpc } from '@/trpc/client'
import type { AppRouterOutput } from '@/trpc/routers/_app'
import { useEffect, useState } from 'react'
import type { RecentGroups } from './recent-groups-helpers'

export type DashboardBalance =
  AppRouterOutput['groups']['balances']['forUser']['balances'][number]

export function useDashboardBalances(
  groups: RecentGroups,
  savedGroups: AccountGroup[],
) {
  const [guestParticipants, setGuestParticipants] = useState<
    Map<string, string> | undefined
  >()

  useEffect(() => {
    const participants = new Map<string, string>()
    for (const { id } of groups) {
      const participantId = localStorage.getItem(`${id}-activeUser`)
      if (participantId && participantId !== 'None')
        participants.set(id, participantId)
    }
    setGuestParticipants(participants)
  }, [groups])

  const accountParticipants = new Map(
    savedGroups.map(({ id, participantId }) => [id, participantId]),
  )
  const activeUserGroups = groups.flatMap(({ id }) => {
    const participantId =
      accountParticipants.get(id) ?? guestParticipants?.get(id)
    return participantId ? [{ groupId: id, participantId }] : []
  })
  const queries = trpc.useQueries((query) =>
    Array.from(
      {
        length: guestParticipants
          ? Math.ceil(activeUserGroups.length / MAX_GROUPS_PER_QUERY)
          : 0,
      },
      (_, index) =>
        query.groups.balances.forUser(
          {
            groups: activeUserGroups.slice(
              index * MAX_GROUPS_PER_QUERY,
              (index + 1) * MAX_GROUPS_PER_QUERY,
            ),
          },
          { refetchOnMount: 'always' },
        ),
    ),
  )
  const balances = queries.flatMap(({ data }) => data?.balances ?? [])

  return {
    balances,
    balancesByGroup: new Map(
      balances.map((balance) => [balance.groupId, balance]),
    ),
    unselectedGroupIds: guestParticipants
      ? new Set(
          groups
            .filter(
              ({ id }) =>
                !accountParticipants.has(id) && !guestParticipants.has(id),
            )
            .map(({ id }) => id),
        )
      : new Set<string>(),
    isLoading: queries.some(({ isPending }) => isPending),
    isError: queries.some(({ isError }) => isError),
    retry: () =>
      queries.forEach(({ isError, refetch }) => {
        if (isError) void refetch()
      }),
  }
}
