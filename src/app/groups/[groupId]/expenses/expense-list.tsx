'use client'

import { ExpenseCard } from '@/app/groups/[groupId]/expenses/expense-card'
import { Button } from '@/components/ui/button'
import { SearchBar } from '@/components/ui/search-bar'
import { Skeleton } from '@/components/ui/skeleton'
import {
  EXPENSE_GROUPS,
  getGroupedExpensesByDate,
  getWeekStartsOn,
} from '@/lib/date-groups'
import { hasInvalidStoredSplit } from '@/lib/shares'
import { getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import dayjs from 'dayjs'
import { ListChecks, Receipt, Search, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { forwardRef, useEffect, useMemo, useState } from 'react'
import { useInView } from 'react-intersection-observer'
import { useDebounce } from 'use-debounce'
import { useCurrentGroup } from '../current-group-context'
import { BulkExpenseDialog, type ListExpense } from './bulk-expense-dialog'

const PAGE_SIZE = 20

// In all-pages mode, remember only explicit exclusions as more pages arrive.
type Selection = { all: boolean; ids: Set<string> }
function newSelection(all = false): Selection {
  return { all, ids: new Set<string>() }
}

export function ExpenseList() {
  const utils = trpc.useUtils()

  useEffect(() => {
    // Until we use tRPC more widely and can invalidate the cache on expense
    // update, it's easier and safer to invalidate the cache on page load.
    utils.groups.expenses.invalidate()
  }, [utils])

  const t = useTranslations('Expenses')
  const { groupId, group } = useCurrentGroup()
  const searchParams = useSearchParams()
  const [searchText, setSearchText] = useState('')
  const [debouncedSearchText] = useDebounce(searchText, 300)

  const participants = group?.participants
  const payerId = participants?.find(
    ({ id }) => id === searchParams.get('payer'),
  )?.id
  const kindParam = searchParams.get('kind')
  const kind =
    kindParam === 'expense' || kindParam === 'reimbursement'
      ? kindParam
      : undefined

  function setFilter(key: 'payer' | 'kind', value: string) {
    const url = new URL(window.location.href)
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
    window.history.replaceState(null, '', url)
  }

  useEffect(() => {
    if (!participants) return

    const activeUser = localStorage.getItem('newGroup-activeUser')
    const newUser = localStorage.getItem(`${groupId}-newUser`)
    if (activeUser || newUser) {
      localStorage.removeItem('newGroup-activeUser')
      localStorage.removeItem(`${groupId}-newUser`)
      if (activeUser === 'None') {
        localStorage.setItem(`${groupId}-activeUser`, 'None')
      } else {
        const userId = participants.find(
          (p) => p.name === (activeUser || newUser),
        )?.id
        if (userId) {
          localStorage.setItem(`${groupId}-activeUser`, userId)
        }
      }
    }
  }, [groupId, participants])

  return (
    <>
      <div className="mx-4 grid grid-cols-2 gap-2 sm:mx-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <SearchBar maxLength={200} onValueChange={setSearchText} />
        </div>
        <select
          aria-label={t('Filters.payer')}
          value={payerId ?? ''}
          disabled={!participants?.length}
          onChange={(event) => setFilter('payer', event.target.value)}
          className="h-11 min-w-0 rounded-md border border-input bg-background px-2 text-base sm:text-sm"
        >
          <option value="">{t('Filters.allPayers')}</option>
          {participants?.map(({ id, name }) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('Filters.kind')}
          value={kind ?? ''}
          onChange={(event) => setFilter('kind', event.target.value)}
          className="h-11 min-w-0 rounded-md border border-input bg-background px-2 text-base sm:text-sm"
        >
          <option value="">{t('Filters.allKinds')}</option>
          <option value="expense">{t('Filters.expense')}</option>
          <option value="reimbursement">{t('Filters.reimbursement')}</option>
        </select>
      </div>
      <ExpenseListForSearch
        key={JSON.stringify([groupId, debouncedSearchText, payerId, kind])}
        groupId={groupId}
        searchText={debouncedSearchText}
        payerId={payerId}
        kind={kind}
      />
    </>
  )
}

const ExpenseListForSearch = ({
  groupId,
  searchText,
  payerId,
  kind,
}: {
  groupId: string
  searchText: string
  payerId?: string
  kind?: 'expense' | 'reimbursement'
}) => {
  const { group } = useCurrentGroup()
  const [selection, setSelection] = useState<Selection | null>(null)
  const [editing, setEditing] = useState<ListExpense[] | null>(null)
  const bulk = useTranslations('Expenses.Bulk')
  const t = useTranslations('Expenses')
  const locale = useLocale()
  const weekStartsOn = getWeekStartsOn(locale)
  const { ref: loadingRef, inView } = useInView()

  const {
    data,
    isLoading: expensesAreLoading,
    fetchNextPage,
    hasNextPage: hasMore,
    isFetching,
    isFetchNextPageError,
  } = trpc.groups.expenses.list.useInfiniteQuery(
    { groupId, limit: PAGE_SIZE, filter: searchText, payerId, kind },
    {
      getNextPageParam: ({ hasMore, nextCursor }) =>
        hasMore ? nextCursor : undefined,
    },
  )
  // An insertion while paging can shift an expense onto the next page.
  // Never preview or submit the same ID twice.
  const expenses = useMemo(() => {
    if (!data) return undefined
    const unique = new Map<string, ListExpense>()
    for (const page of data.pages)
      for (const expense of page.expenses) unique.set(expense.id, expense)
    return [...unique.values()]
  }, [data])
  const loadingAll = !!selection?.all && hasMore

  const isLoading = expensesAreLoading || !expenses || !group

  useEffect(() => {
    if (
      (inView || loadingAll) &&
      hasMore &&
      !isFetching &&
      !isFetchNextPageError
    )
      void fetchNextPage({ cancelRefetch: false })
  }, [
    fetchNextPage,
    hasMore,
    inView,
    loadingAll,
    isFetching,
    isFetchNextPageError,
  ])

  const groupedExpensesByDate = useMemo(
    () =>
      expenses ? getGroupedExpensesByDate(expenses, dayjs(), weekStartsOn) : {},
    [expenses, weekStartsOn],
  )

  if (isLoading) return <ExpensesLoading />

  const isFiltered = Boolean(searchText || payerId || kind)
  if (expenses.length === 0)
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <div
          className="grid size-12 place-items-center rounded-2xl icon-tile"
          aria-hidden
        >
          {isFiltered ? (
            <Search className="size-5" />
          ) : (
            <Receipt className="size-5" />
          )}
        </div>
        <p className="text-sm font-medium">
          {t(isFiltered ? 'noSearchResults' : 'noExpenses')}
        </p>
        {!isFiltered && (
          <Button variant="outline" asChild>
            <Link href={`/groups/${groupId}/expenses/create`}>
              {t('createFirst')}
            </Link>
          </Button>
        )}
      </div>
    )

  const available = expenses.filter((expense) => !selectionBlock(expense))
  const selected = available.filter(({ id }) => isSelected(id))
  const canEdit =
    !group.deleteAt &&
    (available.length > 0 ||
      selection !== null ||
      (hasMore && kind !== 'reimbursement'))

  function isSelected(id: string) {
    return selection !== null && selection.all !== selection.ids.has(id)
  }

  function selectionFor(expense: ListExpense) {
    if (!canEdit || !selection) return undefined

    const reason = selectionBlock(expense)
    if (reason) return { reason: bulk(reason) }
    const { id } = expense
    return {
      checked: isSelected(id),
      toggle: () => {
        const ids = new Set(selection.ids)
        if (ids.has(id)) ids.delete(id)
        else ids.add(id)
        setSelection({ all: selection.all, ids })
      },
    }
  }

  const loadError = isFetchNextPageError && (
    <div
      role="alert"
      className="mx-4 flex flex-wrap items-center gap-x-3 text-sm text-destructive sm:mx-6"
    >
      {bulk('loadError')}
      <Button
        variant="link"
        className="h-11 px-0"
        onClick={() => void fetchNextPage()}
      >
        {bulk('retry')}
      </Button>
    </div>
  )

  return (
    <>
      {canEdit &&
        (selection === null ? (
          <Button
            className="mx-4 h-11 self-start sm:mx-6"
            variant="outline"
            onClick={() => setSelection(newSelection())}
          >
            <ListChecks className="me-2 size-4" aria-hidden />
            {bulk('start')}
          </Button>
        ) : (
          <>
            <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-2 border-y bg-card px-4 py-2 shadow-sm sm:px-6">
              <div className="flex items-center gap-2">
                <Button
                  className="size-11"
                  variant="ghost"
                  size="icon"
                  aria-label={bulk('cancel')}
                  onClick={() => setSelection(null)}
                >
                  <X className="size-5" />
                </Button>
                <span className="text-sm font-medium" aria-live="polite">
                  {bulk('selected', { count: selected.length })}
                </span>
              </div>
              <Button
                className="h-11"
                disabled={!selected.length || loadingAll}
                onClick={() => setEditing(selected)}
              >
                {bulk(loadingAll && !isFetchNextPageError ? 'loading' : 'edit')}
              </Button>
            </div>
            <div className="mx-4 flex flex-wrap items-center gap-x-4 text-sm sm:mx-6">
              {(!selection.all || selection.ids.size > 0) && (
                <Button
                  variant="link"
                  className="h-11 px-0"
                  onClick={() => setSelection(newSelection(true))}
                >
                  {bulk('all')}
                </Button>
              )}
              {(selected.length > 0 || selection.all) && (
                <Button
                  variant="link"
                  className="h-11 px-0"
                  onClick={() => setSelection(newSelection())}
                >
                  {bulk('clear')}
                </Button>
              )}
              {available.length < expenses.length && (
                <span className="text-xs text-muted-foreground">
                  {bulk('hint')}
                </span>
              )}
            </div>
            {loadingAll && loadError}
          </>
        ))}
      {editing && (
        <BulkExpenseDialog
          expenses={editing}
          onClose={(saved) => {
            setEditing(null)
            if (saved) setSelection(null)
          }}
        />
      )}
      {Object.values(EXPENSE_GROUPS).map((expenseGroup: string) => {
        let groupExpenses = groupedExpensesByDate[expenseGroup]
        if (!groupExpenses || groupExpenses.length === 0) return null

        return (
          <section key={expenseGroup}>
            <h3 className="border-y bg-muted/60 px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground sm:px-6">
              {t(`Groups.${expenseGroup}`)}
            </h3>
            <div className="divide-y">
              {groupExpenses.map((expense) => (
                <ExpenseCard
                  key={expense.id}
                  expense={expense}
                  selection={selectionFor(expense)}
                  currency={getCurrencyFromGroup(group)}
                  groupId={groupId}
                  participantCount={group.participants.length}
                />
              ))}
            </div>
          </section>
        )
      })}
      {hasMore && !isFetchNextPageError && <ExpensesLoading ref={loadingRef} />}
      {!loadingAll && loadError}
    </>
  )
}

function selectionBlock(expense: ListExpense) {
  if (expense.isReimbursement) return 'blockedReimbursement'
  if (expense.hasReceipt) return 'blockedReceipt'
  if (hasInvalidStoredSplit(expense)) return 'blockedInvalidSplit'
  return null
}

const ExpensesLoading = forwardRef<HTMLDivElement>((_, ref) => {
  return (
    <div ref={ref}>
      <Skeleton className="mx-4 sm:mx-6 mt-1 mb-2 h-3 w-32 rounded-full" />
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex justify-between items-start px-2 sm:px-6 py-4 text-sm gap-2"
        >
          <div className="flex-0 pl-2 pr-1">
            <Skeleton className="h-4 w-4 rounded-full" />
          </div>
          <div className="flex-1 flex flex-col gap-2">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-32 rounded-full" />
          </div>
          <div className="flex-0 flex flex-col gap-2 items-end mr-2 sm:mr-12">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
})
ExpensesLoading.displayName = 'ExpensesLoading'
