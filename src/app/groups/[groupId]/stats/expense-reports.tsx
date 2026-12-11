'use client'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import type { Currency } from '@/lib/currency'
import type { SpendingReports } from '@/lib/totals'
import { formatCurrency, formatDateOnly } from '@/lib/utils'
import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'

export function ExpenseReports({
  groupId,
  reports,
  currency,
}: {
  groupId: string
  reports?: SpendingReports
  currency?: Currency
}) {
  const t = useTranslations('Stats.Reports')
  const locale = useLocale()
  const ready = reports && currency

  return (
    <div className="mb-4 grid items-start gap-4 lg:grid-cols-2">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('flowTitle')}</CardTitle>
          <CardDescription>{t('flowDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {!ready ? (
            <ReportSkeleton />
          ) : (
            <dl className="divide-y">
              {(['purchases', 'refunds', 'reimbursements'] as const).map(
                (key) => (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <dt className="min-w-0 text-sm wrap-anywhere">
                      {t(key)}
                      <span className="block text-xs text-muted-foreground">
                        {t('transactions', { count: reports[key].count })}
                      </span>
                    </dt>
                    <dd className="shrink-0 text-end text-sm font-medium tabular-nums">
                      {formatCurrency(currency, reports[key].total, locale)}
                    </dd>
                  </div>
                ),
              )}
            </dl>
          )}
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('largestTitle')}</CardTitle>
          <CardDescription>{t('largestDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {!ready ? (
            <ReportSkeleton />
          ) : reports.largest.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('largestEmpty')}</p>
          ) : (
            <ol className="divide-y">
              {reports.largest.map(
                ({ id, title, amount, expenseDate, paidBy }) => (
                  <li key={id}>
                    <Link
                      href={`/groups/${groupId}/expenses/${id}/edit`}
                      className="flex min-h-11 items-center gap-2 rounded-sm py-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium wrap-anywhere">{title}</p>
                        <p className="text-xs text-muted-foreground wrap-anywhere">
                          {paidBy.name} ·{' '}
                          {formatDateOnly(expenseDate, locale, {
                            dateStyle: 'medium',
                          })}
                        </p>
                      </div>
                      <span className="shrink-0 text-end font-semibold tabular-nums">
                        {formatCurrency(currency, amount, locale)}
                      </span>
                      <ChevronRight
                        className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                        aria-hidden
                      />
                    </Link>
                  </li>
                ),
              )}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function ReportSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      {[0, 1, 2].map((row) => (
        <Skeleton className="h-6 w-full" key={row} />
      ))}
    </div>
  )
}
