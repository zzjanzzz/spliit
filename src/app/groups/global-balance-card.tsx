'use client'

import { RecentGroups } from '@/app/groups/recent-groups-helpers'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import type { AccountGroup } from '@/lib/account-groups'
import { Currency } from '@/lib/currency'
import { MAX_GROUPS_PER_QUERY } from '@/lib/group-query-limits'
import { cn, formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { Wallet } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

type CurrencyBalance = {
  currency: Currency
  amount: number
}

export function GlobalBalanceCard({
  groups,
  savedGroups,
}: {
  groups: RecentGroups
  savedGroups: AccountGroup[]
}) {
  const [activeUserGroups, setActiveUserGroups] = useState<
    { groupId: string; participantId: string }[] | null
  >(null)

  useEffect(() => {
    const accountParticipants = new Map(
      savedGroups.map(({ id, participantId }) => [id, participantId]),
    )
    setActiveUserGroups(
      groups.flatMap((group) => {
        const participantId =
          accountParticipants.get(group.id) ??
          localStorage.getItem(`${group.id}-activeUser`)
        if (!participantId || participantId === 'None') return []
        return [{ groupId: group.id, participantId }]
      }),
    )
  }, [groups, savedGroups])

  // Wait until local storage has been read on the client.
  if (activeUserGroups === null) return null

  // Nothing to aggregate until the user has told us who they are in a group.
  if (activeUserGroups.length === 0) return null

  return <GlobalBalanceCard_ activeUserGroups={activeUserGroups} />
}

function GlobalBalanceCard_({
  activeUserGroups,
}: {
  activeUserGroups: { groupId: string; participantId: string }[]
}) {
  const locale = useLocale()
  const t = useTranslations('Groups.GlobalBalance')
  const { data, isLoading, isError, refetch } =
    trpc.groups.balances.forUser.useQuery({
      groups: activeUserGroups.slice(0, MAX_GROUPS_PER_QUERY),
    })

  // Amounts from different currencies cannot be summed, so we aggregate them
  // into one bucket per currency.
  const byCurrency = new Map<string, CurrencyBalance>()
  for (const balance of data?.balances ?? []) {
    const currency = getCurrencyFromGroup(balance)
    const key = currency.code || `custom:${currency.symbol}`
    const existing = byCurrency.get(key)
    if (existing) {
      existing.amount += balance.amount
    } else {
      byCurrency.set(key, { currency, amount: balance.amount })
    }
  }

  const currencyBalances = [...byCurrency.values()]
  const isSettledUp = currencyBalances.every(({ amount }) => amount === 0)

  return (
    <Card className="group-banner flex flex-wrap items-center justify-between gap-4 p-4 sm:gap-6 sm:p-6">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div
          className="grid size-10 shrink-0 place-items-center rounded-xl icon-tile"
          aria-hidden
        >
          <Wallet className="size-5" />
        </div>
        <div className="space-y-1">
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </div>
      </div>
      <div className="w-full sm:w-auto sm:max-w-full" aria-busy={isLoading}>
        {isError ? (
          <div className="space-y-2 text-sm">
            <p role="alert" className="text-muted-foreground">
              {t('loadError')}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading ? (
          <Skeleton className="h-16 w-32 rounded-xl" />
        ) : isSettledUp ? (
          <p className="text-muted-foreground text-sm">{t('settledUp')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {currencyBalances.map(({ currency, amount }) => {
              if (amount === 0) return null
              const formatted = formatCurrency(
                currency,
                Math.abs(amount),
                locale,
              )
              return (
                <li
                  key={currency.code || currency.symbol}
                  className="flex min-h-16 min-w-32 flex-col justify-center rounded-xl border bg-card px-3 py-2"
                >
                  <span className="block text-xs text-muted-foreground">
                    {amount > 0 ? t('owedToYou') : t('youOwe')}
                  </span>
                  <span
                    className={cn(
                      'font-bold tracking-tight tabular-nums sm:text-lg',
                      amount > 0 ? 'amount-positive' : 'amount-negative',
                    )}
                  >
                    {formatted}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Card>
  )
}
