'use client'

import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Currency } from '@/lib/currency'
import { cn, formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { Wallet } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { DashboardBalance } from './use-dashboard-balances'

type CurrencyBalance = {
  currency: Currency
  amount: number
}

export function GlobalBalanceCard({
  balances,
  isLoading,
  isError,
  retry,
}: {
  balances: DashboardBalance[]
  isLoading: boolean
  isError: boolean
  retry: () => void
}) {
  const locale = useLocale()
  const t = useTranslations('Groups.GlobalBalance')

  if (!isLoading && !isError && balances.length === 0) return null

  // Amounts from different currencies cannot be summed, so we aggregate them
  // into one bucket per currency.
  const byCurrency = new Map<string, CurrencyBalance>()
  for (const balance of balances) {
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
    <Card
      role="region"
      aria-labelledby="dashboard-total-balance"
      className="group-banner flex flex-wrap items-center justify-between gap-4 p-4 sm:gap-6 sm:p-6"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div
          className="grid size-10 shrink-0 place-items-center rounded-xl icon-tile"
          aria-hidden
        >
          <Wallet className="size-5" />
        </div>
        <div className="space-y-1">
          <CardTitle id="dashboard-total-balance">{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </div>
      </div>
      <div className="w-full sm:w-auto sm:max-w-full" aria-busy={isLoading}>
        {isError ? (
          <div className="space-y-2 text-sm">
            <p role="alert" className="text-muted-foreground">
              {t('loadError')}
            </p>
            <Button variant="outline" size="sm" onClick={retry}>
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
