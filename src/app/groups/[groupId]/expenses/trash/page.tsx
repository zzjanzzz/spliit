'use client'

import { Button } from '@/components/ui/button'
import { formatCurrency, formatDate, getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useState } from 'react'
import {
  canActAsPayer,
  useActiveUser,
  useCurrentGroup,
} from '../../current-group-context'

export default function ExpenseTrashPage() {
  const { groupId, group } = useCurrentGroup()
  const t = useTranslations('Expenses.Trash')
  const accountText = useTranslations('Account')
  const locale = useLocale()
  const participantId = useActiveUser(groupId) ?? undefined
  const [page, setPage] = useState(0)
  const utils = trpc.useUtils()
  const trash = trpc.groups.expenses.trash.useQuery({ groupId, page })
  const restore = trpc.groups.expenses.restore.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.groups.expenses.invalidate(),
        utils.groups.activities.invalidate(),
        utils.groups.stats.invalidate(),
      ])
    },
    onError: () => void trash.refetch(),
  })
  const currency = group && getCurrencyFromGroup(group)

  return (
    <section className="app-panel space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Button asChild variant="outline" size="sm">
          <Link href={`/groups/${groupId}/expenses`}>{t('back')}</Link>
        </Button>
      </header>
      <p className="text-sm text-muted-foreground">{t('retention')}</p>
      {trash.isPending && <p role="status">{t('loading')}</p>}
      {trash.isError && (
        <p role="alert" className="text-destructive">
          {t('loadError')}
        </p>
      )}
      {restore.isError && (
        <p role="alert" className="text-destructive">
          {t('restoreError')}
        </p>
      )}
      {trash.data?.expenses.length === 0 && <p>{t('empty')}</p>}
      <ul className="divide-y">
        {trash.data?.expenses.map((expense) => (
          <li
            key={expense.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="min-w-0 space-y-1">
              <p className="wrap-anywhere font-medium">
                {expense.title}
                {currency &&
                  ` · ${formatCurrency(currency, expense.amount, locale)}`}
              </p>
              <p className="text-sm text-muted-foreground">
                {t('expires', {
                  date: formatDate(expense.expiresAt, locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })}
              </p>
            </div>
            {group && canActAsPayer(group, expense.paidById) ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={restore.isPending}
                onClick={() =>
                  restore.mutate({
                    groupId,
                    expenseId: expense.id,
                    participantId,
                  })
                }
              >
                {t('restore')}
              </Button>
            ) : (
              group && (
                <p className="text-sm text-muted-foreground">
                  {accountText('protectedRestore')}
                </p>
              )
            )}
          </li>
        ))}
      </ul>
      {(page > 0 || trash.data?.hasNextPage) && (
        <nav className="flex gap-2" aria-label={t('title')}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page === 0 || trash.isFetching}
            onClick={() => setPage(page - 1)}
          >
            {t('previous')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              !trash.data?.hasNextPage || trash.isFetching || page === 9999
            }
            onClick={() => setPage(page + 1)}
          >
            {t('next')}
          </Button>
        </nav>
      )}
    </section>
  )
}
