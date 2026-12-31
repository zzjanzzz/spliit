'use client'

import { ActiveUserBalance } from '@/app/groups/[groupId]/expenses/active-user-balance'
import { CategoryIcon } from '@/app/groups/[groupId]/expenses/category-icon'
import { DocumentsCount } from '@/app/groups/[groupId]/expenses/documents-count'
import { Checkbox } from '@/components/ui/checkbox'
import { Locale } from '@/i18n/request'
import { getGroupExpenses } from '@/lib/api'
import { Currency, getCurrency } from '@/lib/currency'
import { hasInvalidStoredSplit } from '@/lib/shares'
import { cn, formatCurrency, formatDateOnly } from '@/lib/utils'
import { ChevronRight, LockKeyhole, MessageCircle } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { Fragment, useState } from 'react'

type Expense = Awaited<ReturnType<typeof getGroupExpenses>>[number]

function Participants({
  expense,
  participantCount,
}: {
  expense: Expense
  participantCount: number
}) {
  const t = useTranslations('ExpenseCard')
  const key = expense.amount > 0 ? 'paidBy' : 'receivedBy'
  const paidFor =
    expense.paidFor.length == participantCount && participantCount >= 4 ? (
      <strong>{t('everyone')}</strong>
    ) : (
      expense.paidFor.map((paidFor, index) => (
        <Fragment key={index}>
          {index !== 0 && <>, </>}
          <strong>{paidFor.participant.name}</strong>
        </Fragment>
      ))
    )

  const participants = t.rich(key, {
    strong: (chunks) => <strong>{chunks}</strong>,
    paidBy: expense.paidBy.name,
    paidFor: () => paidFor,
    forCount: expense.paidFor.length,
  })
  return <>{participants}</>
}

function BlockedSelection({
  title,
  reason,
}: {
  title: string
  reason: string
}) {
  const t = useTranslations('Expenses.Bulk')
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-label={t('whyBlocked', { title })}
        aria-expanded={expanded}
        className="mx-2 size-5 shrink-0 self-center after:absolute after:inset-0 after:z-10 after:cursor-pointer focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        onClick={() => setExpanded(!expanded)}
      >
        <LockKeyhole className="size-5" aria-hidden />
      </button>
      {expanded && (
        <p
          role="alert"
          className="order-last basis-full text-sm font-medium text-destructive wrap-anywhere"
        >
          {reason}
        </p>
      )}
    </>
  )
}

type Props = {
  expense: Expense & { commentCount: number; unreadCommentCount: number }
  currency: Currency
  groupId: string
  selection?: { reason: string } | { checked: boolean; toggle: () => void }
  participantCount: number
}

export function ExpenseCard({
  expense,
  currency,
  groupId,
  selection,
  participantCount,
}: Props) {
  const locale = useLocale() as Locale
  const t = useTranslations('ExpenseCard')

  const blocked = selection && 'reason' in selection
  const expensePath = `/groups/${groupId}/expenses/${expense.id}/edit`
  const { commentCount, unreadCommentCount } = expense
  const hasUnreadComments = unreadCommentCount > 0
  const commentLabel = t('commentCount', { count: commentCount })
  const chatLabel = hasUnreadComments
    ? `${commentLabel}, ${t('unreadCommentCount', { count: unreadCommentCount })}`
    : commentLabel

  const originalAmount =
    expense.originalAmount != null &&
    expense.originalCurrency &&
    expense.originalCurrency !== currency.code
      ? formatCurrency(
          getCurrency(expense.originalCurrency, locale),
          expense.originalAmount,
          locale,
        )
      : null

  return (
    <div
      data-testid="expense-card"
      data-expense-id={expense.id}
      className={cn(
        'group relative flex items-start gap-2.5 px-4 py-3.5 text-sm transition-colors sm:gap-4 sm:px-6',
        blocked
          ? 'flex-wrap bg-muted/70 text-muted-foreground [&>div]:grayscale'
          : 'hover:bg-accent/70 focus-within:bg-accent/70',
        !blocked && selection?.checked && 'bg-primary/10',
      )}
    >
      {blocked ? (
        <BlockedSelection title={expense.title} reason={selection.reason} />
      ) : selection ? (
        <Checkbox
          aria-label={expense.title}
          checked={selection.checked}
          onCheckedChange={selection.toggle}
          className="mx-2 size-5 self-center after:absolute after:inset-0 after:cursor-pointer"
        />
      ) : (
        <span
          className="grid size-9 shrink-0 place-items-center rounded-xl icon-tile sm:size-10"
          aria-hidden
        >
          <CategoryIcon
            category={expense.category}
            className="size-4 sm:size-[1.125rem]"
          />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-0.5 wrap-anywhere">
        {selection ? (
          <span className="block font-semibold leading-snug">
            {expense.title}
          </span>
        ) : (
          <Link
            href={expensePath}
            className={cn(
              'block w-fit font-semibold leading-snug after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring',
              expense.isReimbursement && 'italic',
            )}
          >
            {expense.title}
          </Link>
        )}
        <div className="text-xs leading-relaxed text-muted-foreground [&_strong]:font-medium">
          <Participants expense={expense} participantCount={participantCount} />
        </div>
        <div className="text-xs text-muted-foreground">
          <ActiveUserBalance {...{ groupId, currency, expense }} />
        </div>
        {!selection && hasInvalidStoredSplit(expense) && (
          <div className="text-xs font-medium text-destructive">
            {t('reviewSplit')}
          </div>
        )}
        {!selection && commentCount > 0 && (
          <Link
            href={`${expensePath}?view=comments`}
            aria-label={chatLabel}
            className={cn(
              'relative z-10 mt-2 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              hasUnreadComments
                ? 'border-primary/25 bg-primary/10 text-primary hover:bg-primary/15'
                : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <MessageCircle aria-hidden className="size-3.5 shrink-0" />
            <span aria-hidden>{commentCount}</span>
            {hasUnreadComments && (
              <span
                aria-hidden
                className="rounded-full bg-primary/15 px-1.5 py-0.5"
              >
                {t('newCommentCount', { count: unreadCommentCount })}
              </span>
            )}
          </Link>
        )}
      </div>
      <div className="flex min-w-0 max-w-[42%] flex-col items-end gap-0.5 text-end">
        <div
          className={cn(
            'font-semibold tracking-tight tabular-nums wrap-anywhere sm:text-base',
            expense.isReimbursement && 'italic',
          )}
        >
          {formatCurrency(currency, expense.amount, locale)}
        </div>
        {originalAmount && (
          <div className="text-xs text-muted-foreground tabular-nums wrap-anywhere">
            {originalAmount}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <DocumentsCount count={expense._count.documents} />
          <span>
            {formatDateOnly(expense.expenseDate, locale, {
              dateStyle: 'medium',
            })}
          </span>
        </div>
      </div>
      {!selection && (
        <ChevronRight
          className="hidden size-4 shrink-0 self-center text-muted-foreground transition-colors group-hover:text-primary sm:block rtl:rotate-180"
          aria-hidden
        />
      )}
    </div>
  )
}
