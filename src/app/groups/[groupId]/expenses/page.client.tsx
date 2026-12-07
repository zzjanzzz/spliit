'use client'

import { ActiveUserModal } from '@/app/groups/[groupId]/expenses/active-user-modal'
import {
  CreateFromReceiptButton,
  ReceiptScanQueue,
} from '@/app/groups/[groupId]/expenses/create-from-receipt-button'
import { ExpenseList } from '@/app/groups/[groupId]/expenses/expense-list'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { TrackPage } from '@/lib/analytics/track-page'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect } from 'react'
import { useCurrentGroup } from '../current-group-context'
import { ExpenseActionsMenu } from './expense-actions-menu'

export default function GroupExpensesPageClient({
  enableReceiptExtract,
}: {
  enableReceiptExtract: boolean
}) {
  const t = useTranslations('Expenses')
  const { groupId, group } = useCurrentGroup()
  const createHref = `/groups/${groupId}/expenses/create`

  useEffect(() => {
    const workers = navigator.serviceWorker
    if (!workers) return
    const refresh = () => {
      if (navigator.onLine && !document.hidden)
        workers.controller?.postMessage({
          type: 'REFRESH_OFFLINE_HISTORY',
          groupId,
        })
    }
    refresh()
    window.addEventListener('online', refresh)
    workers.addEventListener('controllerchange', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      workers.removeEventListener('controllerchange', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [groupId])

  return (
    <>
      <TrackPage path={`/groups/${groupId}/expenses`} />
      <Card className="min-w-0 overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 pt-4 sm:flex sm:flex-wrap sm:px-6 sm:pt-6">
          <h2 className="text-xl font-semibold tracking-tight wrap-anywhere sm:me-auto sm:text-2xl">
            {t('title')}
          </h2>
          <ExpenseActionsMenu
            groupId={groupId}
            showOfflineCapture={!!group && !group.deleteAt}
          />
          <div className="col-span-2 flex gap-2">
            <Button
              asChild
              className="h-auto min-h-11 min-w-0 flex-1 gap-1.5 px-2 text-center whitespace-normal wrap-anywhere sm:min-h-10 sm:flex-none sm:px-4"
            >
              <Link
                href={createHref}
                onNavigate={(event) => {
                  if (navigator.onLine) return
                  event.preventDefault()
                  window.location.assign(createHref)
                }}
              >
                <Plus className="size-4 shrink-0" aria-hidden />
                {t('create')}
              </Link>
            </Button>
            {enableReceiptExtract && <CreateFromReceiptButton />}
          </div>
        </div>

        <CardContent className="flex flex-col gap-4 p-0 pt-4 pb-2 sm:p-0 sm:pt-5 sm:pb-3">
          {enableReceiptExtract && <ReceiptScanQueue />}
          <ExpenseList />
        </CardContent>
      </Card>

      <ActiveUserModal groupId={groupId} />
    </>
  )
}
