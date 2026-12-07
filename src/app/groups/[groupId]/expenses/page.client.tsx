'use client'

import { ActiveUserModal } from '@/app/groups/[groupId]/expenses/active-user-modal'
import {
  CreateFromReceiptButton,
  ReceiptScanQueue,
} from '@/app/groups/[groupId]/expenses/create-from-receipt-button'
import { ExpenseList } from '@/app/groups/[groupId]/expenses/expense-list'
import ExportButton from '@/app/groups/[groupId]/export-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { TrackPage } from '@/lib/analytics/track-page'
import { CloudOff, Plus, Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect } from 'react'
import { useCurrentGroup } from '../current-group-context'

export default function GroupExpensesPageClient({
  enableReceiptExtract,
}: {
  enableReceiptExtract: boolean
}) {
  const t = useTranslations('Expenses')
  const offline = useTranslations('Pwa')
  const locale = useLocale()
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
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 pt-4 sm:flex sm:flex-wrap sm:gap-x-4 sm:px-6 sm:pt-6">
          <h2 className="text-xl font-semibold tracking-tight wrap-anywhere sm:me-auto sm:text-2xl">
            {t('title')}
          </h2>
          <Button asChild className="gap-1.5 px-2.5 sm:gap-2 sm:px-4">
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
          <div className="col-span-2 flex flex-wrap items-center gap-1.5 sm:gap-2">
            {enableReceiptExtract && <CreateFromReceiptButton />}
            {group && !group.deleteAt && (
              <Button asChild variant="outline">
                <a
                  href={`/offline-expenses.html?group=${encodeURIComponent(groupId)}&lang=${locale}`}
                >
                  <CloudOff className="size-4" aria-hidden />
                  {offline('capture')}
                </a>
              </Button>
            )}
            <ExportButton groupId={groupId} />
            <Button asChild size="icon" variant="outline">
              <Link
                href={`/groups/${groupId}/expenses/trash`}
                title={t('Trash.title')}
                aria-label={t('Trash.title')}
              >
                <Trash2 className="size-4" aria-hidden />
              </Link>
            </Button>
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
