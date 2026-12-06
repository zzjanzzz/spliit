'use client'

import { ActivityType, Participant } from '@/generated/prisma/browser'
import { getCurrency } from '@/lib/currency'
import type { ExpenseChange } from '@/lib/expense-activity'
import {
  DateTimeStyle,
  formatCurrency,
  formatDate,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useCurrentGroup } from '../current-group-context'

export type Activity =
  AppRouterOutput['groups']['activities']['list']['activities'][number]

type Props = {
  groupId: string
  activity: Activity
  participant?: Participant
  dateStyle: DateTimeStyle
}

function useSummary(activity: Activity, participantName?: string) {
  const t = useTranslations('Activity')
  const participant = participantName ?? t('someone')
  const expense = activity.data ?? ''

  const tr = (key: string) =>
    t.rich(key, {
      expense,
      participant,
      em: (chunks) => <em>&ldquo;{chunks}&rdquo;</em>,
      strong: (chunks) => <strong>{chunks}</strong>,
    })

  if (activity.activityType == ActivityType.UPDATE_GROUP) {
    return <>{tr('settingsModified')}</>
  } else if (activity.activityType == ActivityType.CREATE_EXPENSE) {
    return <>{tr('expenseCreated')}</>
  } else if (activity.activityType == ActivityType.UPDATE_EXPENSE) {
    return <>{tr('expenseUpdated')}</>
  } else if (activity.activityType == ActivityType.DELETE_EXPENSE) {
    return <>{tr('expenseDeleted')}</>
  } else if (activity.activityType == ActivityType.TRASH_EXPENSE) {
    return <>{tr('expenseTrashed')}</>
  } else if (activity.activityType == ActivityType.RESTORE_EXPENSE) {
    return <>{tr('expenseRestored')}</>
  } else if (activity.activityType == ActivityType.SCHEDULE_GROUP_DELETION) {
    return <>{tr('groupDeletionScheduled')}</>
  } else if (activity.activityType == ActivityType.RESTORE_GROUP) {
    return <>{tr('groupRestored')}</>
  }
}

function showDetails(
  value: ExpenseChange['before'],
  formatAmount: (n: number) => string,
  participants: Map<string, string>,
): string {
  if (value === null) return '—'
  if (Array.isArray(value))
    return (
      value
        .map((item) => showDetails(item, formatAmount, participants))
        .join('\n') || '—'
    )
  if (typeof value !== 'object') return String(value)
  if (typeof value.name === 'string') {
    if (typeof value.shares === 'number')
      return `${value.name} (${value.shares})`
    if (typeof value.amount === 'number' && Array.isArray(value.participants)) {
      const weights = value.weights
      const assigned = value.participants
        .map((id) => {
          const key = String(id)
          const weight =
            weights && typeof weights === 'object' && !Array.isArray(weights)
              ? weights[key]
              : undefined
          return `${participants.get(key) ?? key}${typeof weight === 'number' ? ` ×${weight}` : ''}`
        })
        .join(', ')
      return [value.name, formatAmount(value.amount), assigned]
        .filter(Boolean)
        .join(' · ')
    }
    return value.name
  }
  return JSON.stringify(value)
}

function ExpenseChangeDetails({ changes }: { changes: ExpenseChange[] }) {
  const { group } = useCurrentGroup()
  const locale = useLocale()
  const t = useTranslations('Activity')
  const participants = new Map(
    group?.participants.map(({ id, name }) => [id, name]),
  )
  const currency = group && getCurrencyFromGroup(group)
  const amount = (value: number) =>
    currency ? formatCurrency(currency, value, locale) : String(value)
  const display = (
    field: ExpenseChange['field'],
    value: ExpenseChange['before'],
  ) => {
    if (field === 'amount' && typeof value === 'number') return amount(value)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (field === 'originalAmount' && typeof value.amount === 'number') {
        const code = typeof value.currency === 'string' ? value.currency : ''
        const originalCurrency = getCurrency(code)
        return originalCurrency.code
          ? formatCurrency(originalCurrency, value.amount, locale)
          : String(value.amount)
      }
      if (field === 'recurrenceSchedule' && typeof value.date === 'string') {
        return typeof value.anchorDay === 'number'
          ? t('recurrenceAnchor', { date: value.date, day: value.anchorDay })
          : value.date
      }
    }
    if (typeof value === 'boolean') return t(value ? 'yes' : 'no')
    return showDetails(value, amount, participants)
  }

  return (
    <details className="mt-2 text-sm">
      <summary className="w-fit cursor-pointer rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {t('changeCount', { count: changes.length })}
      </summary>
      <ul className="mt-2 divide-y rounded-xl border bg-muted/50">
        {changes.map(({ field, before, after }) => (
          <li key={field} className="space-y-2 p-3">
            <p className="font-medium">{t(`Fields.${field}`)}</p>
            {field === 'documents' &&
            Array.isArray(before) &&
            Array.isArray(after) ? (
              <p className="text-muted-foreground">
                {t('documentChanges', {
                  removed: before.filter(
                    (entry) =>
                      !after.some(
                        (other) =>
                          JSON.stringify(other) === JSON.stringify(entry),
                      ),
                  ).length,
                  added: after.filter(
                    (entry) =>
                      !before.some(
                        (other) =>
                          JSON.stringify(other) === JSON.stringify(entry),
                      ),
                  ).length,
                })}
              </p>
            ) : (
              <dl className="grid gap-2 sm:grid-cols-2">
                <div className="min-w-0 rounded-lg bg-card px-2.5 py-2">
                  <dt className="text-xs text-muted-foreground">
                    {t('before')}
                  </dt>
                  <dd className="mt-0.5 max-h-48 overflow-auto tabular-nums wrap-anywhere whitespace-pre-wrap">
                    {display(field, before)}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-card px-2.5 py-2">
                  <dt className="text-xs text-muted-foreground">
                    {t('after')}
                  </dt>
                  <dd className="mt-0.5 max-h-48 overflow-auto tabular-nums wrap-anywhere whitespace-pre-wrap">
                    {display(field, after)}
                  </dd>
                </div>
              </dl>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function ActivityItem({
  groupId,
  activity,
  participant,
  dateStyle,
}: Props) {
  const locale = useLocale()

  const expenseExists = activity.expense !== undefined
  const summary = useSummary(activity, participant?.name)
  const changes = Array.isArray(activity.changes)
    ? (activity.changes as unknown as ExpenseChange[])
    : []

  return (
    <li className="grid items-baseline gap-1.5 px-4 py-3.5 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4 sm:px-6">
      <time
        dateTime={activity.time.toISOString()}
        className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground tabular-nums"
      >
        {dateStyle !== undefined && (
          <span>{formatDate(activity.time, locale, { dateStyle })}</span>
        )}
        <span>{formatDate(activity.time, locale, { timeStyle: 'short' })}</span>
      </time>
      <div className="min-w-0 leading-relaxed wrap-anywhere">
        {expenseExists ? (
          <Link
            href={`/groups/${groupId}/expenses/${activity.expenseId}/edit`}
            className="group flex items-start justify-between gap-2 rounded-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>{summary}</span>
            <ChevronRight
              className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-primary rtl:rotate-180"
              aria-hidden
            />
          </Link>
        ) : (
          summary
        )}
        {changes.length > 0 && <ExpenseChangeDetails changes={changes} />}
      </div>
    </li>
  )
}
