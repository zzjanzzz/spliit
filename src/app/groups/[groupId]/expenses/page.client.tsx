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
import { Plus, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useCurrentGroup } from '../current-group-context'

export default function GroupExpensesPageClient({
  enableReceiptExtract,
}: {
  enableReceiptExtract: boolean
}) {
  const t = useTranslations('Expenses')
  const { groupId } = useCurrentGroup()

  return (
    <>
      <TrackPage path={`/groups/${groupId}/expenses`} />
      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 pt-4 sm:px-6 sm:pt-6">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {t('title')}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {enableReceiptExtract && <CreateFromReceiptButton />}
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
            <Button asChild className="gap-2 px-2.5 sm:px-4">
              <Link
                href={`/groups/${groupId}/expenses/create`}
                title={t('create')}
                aria-label={t('create')}
              >
                <Plus className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('create')}</span>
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
