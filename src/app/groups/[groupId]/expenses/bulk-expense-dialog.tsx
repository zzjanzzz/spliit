'use client'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import {
  extendSplit,
  GROUP_EXPENSE_WRITES_PER_HOUR,
  parseSplitValue,
  reviewedSplit,
  suggestSplit,
} from '@/lib/bulk-split'
import type { Currency } from '@/lib/currency'
import { getExpenseShares } from '@/lib/shares'
import {
  formatCurrency,
  formatDateOnly,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { trpc } from '@/trpc/client'
import type { AppRouterOutput } from '@/trpc/routers/_app'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { useActiveUser, useCurrentGroup } from '../current-group-context'

export type ListExpense =
  AppRouterOutput['groups']['expenses']['list']['expenses'][number]
type Review = { values: string[]; confirmed: boolean; skipped: boolean }

function preview(
  expense: ListExpense,
  ids: string[],
  currency: Currency,
  decimalSeparator: string,
  review?: Review,
) {
  const split = {
    id: expense.id,
    amount: expense.amount,
    splitMode: expense.splitMode,
    paidFor: expense.paidFor.map(({ participant, shares }) => ({
      participantId: participant.id,
      shares,
    })),
  }
  const rows = extendSplit(split, ids)
  if (!rows) return null
  const special = split.splitMode !== 'EVENLY'
  const digits = split.splitMode === 'BY_AMOUNT' ? currency.decimal_digits : 2
  const values =
    review?.values ??
    suggestSplit(split, rows).map((row) =>
      String(row.shares / 10 ** digits).replace('.', decimalSeparator),
    )
  const reviewedShares = special
    ? values.map((value) => parseSplitValue(value, digits))
    : undefined
  const paidFor = reviewedSplit(split, rows, reviewedShares)
  return {
    expense,
    rows,
    special,
    reviewedShares,
    review: review ?? { values, confirmed: false, skipped: false },
    before: getExpenseShares(split),
    after: paidFor && getExpenseShares({ ...split, paidFor }),
  }
}

export function BulkExpenseDialog({
  expenses,
  onClose,
}: {
  expenses: ListExpense[]
  onClose: (saved: boolean) => void
}) {
  const { group, groupId } = useCurrentGroup()
  const actor = useActiveUser(groupId)
  const { toast } = useToast()
  const t = useTranslations('Expenses.Bulk')
  const utils = trpc.useUtils()
  const locale = useLocale()
  const decimalSeparator =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((p) => p.type === 'decimal')?.value === ','
      ? ','
      : '.'
  const [ids, setIds] = useState<string[]>([])
  const [reviews, setReviews] = useState(new Map<string, Review>())
  const save = trpc.groups.expenses.bulkAddParticipants.useMutation({
    onSuccess: ({ updated }) => {
      void utils.groups.invalidate()
      navigator.serviceWorker?.controller?.postMessage({
        type: 'REFRESH_OFFLINE_HISTORY',
        groupId,
      })
      toast({ description: t('success', { count: updated }) })
      onClose(true)
    },
    onError: () => {
      void utils.groups.invalidate()
    },
  })
  if (!group) return null
  const currency = getCurrencyFromGroup(group)
  const names = new Map(group.participants.map((p) => [p.id, p.name]))
  const candidates = group.participants.filter((p) =>
    expenses.some((e) => !e.paidFor.some((row) => row.participant.id === p.id)),
  )
  const previews = expenses.map((e) =>
    preview(e, ids, currency, decimalSeparator, reviews.get(e.id)),
  )
  const changes = previews
    .filter((p) => p !== null)
    .filter((p) => !p.review.skipped)
  const pending = changes.filter((p) => p.special && !p.review.confirmed).length
  const conflict = save.error?.data?.code === 'CONFLICT'
  const canSave =
    changes.length > 0 &&
    changes.length <= GROUP_EXPENSE_WRITES_PER_HOUR &&
    !pending &&
    !group.deleteAt &&
    !save.isPending &&
    !conflict &&
    changes.every(
      (p) => p.after && p.rows.every((row) => names.has(row.participantId)),
    )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose(false)
      }}
    >
      <DialogContent className="flex max-h-[94dvh] w-[calc(100%-1rem)] max-w-2xl flex-col gap-0 overflow-y-auto p-0">
        <div className="shrink-0 border-b p-4 pe-12 sm:p-5 sm:pe-12">
          <DialogTitle>{t('title')}</DialogTitle>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <DialogDescription className="mb-3">
            {t(candidates.length ? 'description' : 'everyone', {
              count: expenses.length,
            })}
          </DialogDescription>
          <fieldset disabled={save.isPending} className="min-w-0 space-y-4">
            <div className="grid gap-2 sm:grid-cols-2">
              {candidates.map((p) => (
                <label
                  key={p.id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm wrap-anywhere has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                >
                  <Checkbox
                    className="size-5"
                    checked={ids.includes(p.id)}
                    onCheckedChange={(checked) => {
                      setIds(
                        checked
                          ? [...ids, p.id]
                          : ids.filter((id) => id !== p.id),
                      )
                      setReviews(new Map())
                    }}
                  />
                  {p.name}
                </label>
              ))}
            </div>
            {!!ids.length && (
              <>
                <h3 className="font-semibold">{t('preview')}</h3>
                {previews.map((p, i) =>
                  p ? (
                    <PreviewCard
                      key={p.expense.id}
                      item={p}
                      currency={currency}
                      names={names}
                      onReview={(review) =>
                        setReviews(new Map(reviews).set(p.expense.id, review))
                      }
                    />
                  ) : (
                    <p
                      key={expenses[i].id}
                      className="text-sm text-muted-foreground wrap-anywhere"
                    >
                      {t('unchanged', { title: expenses[i].title })}
                    </p>
                  ),
                )}
              </>
            )}
          </fieldset>
        </div>
        <div className="shrink-0 space-y-2 border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4">
          {changes.length > GROUP_EXPENSE_WRITES_PER_HOUR && (
            <p role="alert" className="text-sm text-destructive">
              {t('limit', { count: GROUP_EXPENSE_WRITES_PER_HOUR })}
            </p>
          )}
          {save.error && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                conflict
                  ? 'conflict'
                  : save.error.data?.code === 'TOO_MANY_REQUESTS'
                    ? 'quota'
                    : 'error',
              )}
            </p>
          )}
          {!!pending && (
            <p role="status" className="text-sm font-medium">
              {t('pending', { count: pending })}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              className="h-11"
              disabled={save.isPending}
              onClick={() => onClose(false)}
            >
              {t('back')}
            </Button>
            <Button
              disabled={!canSave}
              className="h-11"
              onClick={() =>
                save.mutate({
                  groupId,
                  currency: group.currency,
                  currencyCode: group.currencyCode,
                  participantId: actor ?? undefined,
                  participantIds: ids,
                  expenses: changes.map((p) => ({
                    id: p.expense.id,
                    version: p.expense.splitVersion,
                    reviewedShares: p.reviewedShares,
                  })),
                })
              }
            >
              {t(save.isPending ? 'saving' : 'save', { count: changes.length })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PreviewCard({
  item,
  currency,
  names,
  onReview,
}: {
  item: NonNullable<ReturnType<typeof preview>>
  currency: Currency
  names: Map<string, string>
  onReview: (review: Review) => void
}) {
  const t = useTranslations('Expenses.Bulk')
  const locale = useLocale()
  const money = (value: number) => formatCurrency(currency, value, locale)
  const { expense, rows, before, after, special, review } = item
  const unit =
    expense.splitMode === 'BY_AMOUNT'
      ? currency.code || currency.symbol
      : expense.splitMode === 'BY_PERCENTAGE'
        ? '%'
        : t('shares')

  return (
    <section className="space-y-3 rounded-xl border p-3 text-sm wrap-anywhere sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold">{expense.title}</h4>
          <p className="text-xs text-muted-foreground">
            {formatDateOnly(expense.expenseDate, locale, {
              dateStyle: 'medium',
            })}{' '}
            · {t(expense.splitMode)}
          </p>
        </div>
        <strong className="text-end tabular-nums">
          {money(expense.amount)}
        </strong>
      </div>
      {!review.skipped && (
        <>
          {special && (
            <p className="text-sm text-muted-foreground">
              {t('reviewHint', { unit })}
            </p>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 gap-y-2 tabular-nums">
            <span className="text-xs text-muted-foreground">{t('person')}</span>
            <span className="text-end text-xs text-muted-foreground">
              {t('before')}
            </span>
            <span className="text-end text-xs text-muted-foreground">
              {t('after')}
            </span>
            {rows.map(({ participantId: id }, index) => (
              <div
                key={id}
                className="col-span-3 grid grid-cols-subgrid items-center gap-y-1 border-t pt-2"
              >
                <span>
                  {names.get(id)}
                  {!before.has(id) && (
                    <span className="ms-1 text-xs font-medium text-primary">
                      {t('new')}
                    </span>
                  )}
                </span>
                <span className="text-end text-muted-foreground">
                  {before.has(id) ? money(before.get(id)!) : '—'}
                </span>
                <span className="text-end font-semibold">
                  {after ? money(after.get(id)!) : '—'}
                </span>
                {special && (
                  <label className="col-span-3 flex items-center justify-end gap-2">
                    <Input
                      className="h-11 w-36 text-end"
                      inputMode="decimal"
                      maxLength={16}
                      aria-label={t('value', {
                        name: names.get(id) ?? '',
                        unit,
                      })}
                      value={review.values[index]}
                      onChange={(event) => {
                        const values = [...review.values]
                        values[index] = event.target.value
                        onReview({ ...review, values, confirmed: false })
                      }}
                    />
                    {unit}
                  </label>
                )}
              </div>
            ))}
          </div>
          {!after && (
            <p className="text-destructive" role="alert">
              {t('invalid' + expense.splitMode, {
                total: money(expense.amount),
              })}
            </p>
          )}
        </>
      )}
      {special && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 border-t pt-1">
          {!review.skipped && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium">
              <Checkbox
                className="size-5"
                checked={review.confirmed}
                disabled={!after}
                onCheckedChange={(checked) =>
                  onReview({ ...review, confirmed: checked === true })
                }
              />
              {t('reviewed')}
            </label>
          )}
          <Button
            variant="link"
            className="h-11 px-0"
            onClick={() =>
              onReview({
                ...review,
                skipped: !review.skipped,
                confirmed: false,
              })
            }
          >
            {t(review.skipped ? 'include' : 'skip')}
          </Button>
        </div>
      )}
    </section>
  )
}
