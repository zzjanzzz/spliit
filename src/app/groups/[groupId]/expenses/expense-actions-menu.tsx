'use client'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAnalytics } from '@/lib/analytics/context'
import { CloudOff, Ellipsis, FileDown, FileJson, Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useState } from 'react'

export function ExpenseActionsMenu({
  groupId,
  showOfflineCapture,
}: {
  groupId: string
  showOfflineCapture: boolean
}) {
  const t = useTranslations('Expenses')
  const offline = useTranslations('Pwa')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const sendEvent = useAnalytics()
  const trackExport = (format: 'csv' | 'json') =>
    sendEvent(
      { event: 'group: export expenses', props: { format } },
      `/groups/${groupId}/expenses`,
    )
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          aria-label={t('moreActions')}
          variant="outline"
          size="icon"
          className="size-11 sm:size-10"
          // Wait for the tap to finish before the menu takes pointer input.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setOpen((previous) => !previous)}
        >
          <Ellipsis className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {showOfflineCapture && (
          <DropdownMenuItem asChild className="min-h-11 gap-2 sm:min-h-9">
            <a
              href={`/offline-expenses.html?group=${encodeURIComponent(groupId)}&lang=${locale}`}
            >
              <CloudOff className="size-4 shrink-0" aria-hidden />
              {offline('capture')}
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild className="min-h-11 gap-2 sm:min-h-9">
          <Link
            prefetch={false}
            href={`/groups/${groupId}/expenses/export/json`}
            target="_blank"
            onClick={() => trackExport('json')}
          >
            <FileJson className="size-4 shrink-0" aria-hidden />
            {t('exportJson')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="min-h-11 gap-2 sm:min-h-9">
          <Link
            prefetch={false}
            href={`/groups/${groupId}/expenses/export/csv`}
            target="_blank"
            onClick={() => trackExport('csv')}
          >
            <FileDown className="size-4 shrink-0" aria-hidden />
            {t('exportCsv')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="min-h-11 gap-2 sm:min-h-9">
          <Link href={`/groups/${groupId}/expenses/trash`}>
            <Trash2 className="size-4 shrink-0" aria-hidden />
            {t('Trash.title')}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
