'use client'

import { Button } from '@/components/ui/button'
import { ActivityType, Participant } from '@/generated/prisma/browser'
import { getCurrency } from '@/lib/currency'
import type { ExpenseChange } from '@/lib/expense-activity'
import {
  cn,
  DateTimeStyle,
  formatCurrency,
  formatDate,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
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
    <details
      className="mt-2 text-sm"
      onClick={(event) => event.stopPropagation()}
    >
      <summary className="cursor-pointer font-medium">
        {t('changeCount', { count: changes.length })}
      </summary>
      <ul className="mt-2 divide-y rounded-md border">
        {changes.map(({ field, before, after }) => (
          <li key={field} className="space-y-1 px-2 py-2">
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
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">
                    {t('before')}
                  </dt>
                  <dd className="max-h-48 overflow-auto wrap-anywhere whitespace-pre-wrap">
                    {display(field, before)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">
                    {t('after')}
                  </dt>
                  <dd className="max-h-48 overflow-auto wrap-anywhere whitespace-pre-wrap">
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
  const router = useRouter()
  const locale = useLocale()

  const expenseExists = activity.expense !== undefined
  const summary = useSummary(activity, participant?.name)
  const changes = Array.isArray(activity.changes)
    ? (activity.changes as unknown as ExpenseChange[])
    : []

  return (
    <div
      className={cn(
        'flex justify-between sm:rounded-lg px-2 sm:pr-1 sm:pl-2 py-2 text-sm hover:bg-accent gap-1 items-stretch',
        expenseExists && 'cursor-pointer',
      )}
      onClick={() => {
        if (expenseExists) {
          router.push(`/groups/${groupId}/expenses/${activity.expenseId}/edit`)
        }
      }}
    >
      <div className="flex flex-col justify-between items-start">
        {dateStyle !== undefined && (
          <div className="mt-1 text-xs/5 text-muted-foreground">
            {formatDate(activity.time, locale, { dateStyle })}
          </div>
        )}
        <div className="my-1 text-xs/5 text-muted-foreground">
          {formatDate(activity.time, locale, { timeStyle: 'short' })}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="m-1">{summary}</div>
        {changes.length > 0 && <ExpenseChangeDetails changes={changes} />}
      </div>
      {expenseExists && (
        <Button
          size="icon"
          variant="link"
          className="self-center hidden sm:flex w-5 h-5"
          asChild
        >
          <Link href={`/groups/${groupId}/expenses/${activity.expenseId}/edit`}>
            <ChevronRight className="w-4 h-4" />
          </Link>
        </Button>
      )}
    </div>
  )
}
