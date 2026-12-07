'use client'

import { DeleteGroupNotice } from '@/app/groups/[groupId]/delete-group-notice'
import { useToast } from '@/components/ui/use-toast'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { PropsWithChildren, useEffect } from 'react'
import { CurrentGroupProvider } from './current-group-context'
import { GroupHeader } from './group-header'
import { SaveGroupLocally } from './save-recent-group'

export function GroupLayoutClient({
  groupId,
  children,
}: PropsWithChildren<{ groupId: string }>) {
  const { data, isLoading } = trpc.groups.get.useQuery({ groupId })
  const t = useTranslations('Groups.NotFound')
  const { toast } = useToast()
  const utils = trpc.useUtils()

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = ({ data }: MessageEvent) => {
      if (
        data?.type !== 'OFFLINE_EXPENSES_CHANGED' ||
        data.status !== 'synced' ||
        data.groupId !== groupId
      )
        return
      void utils.groups.expenses.invalidate()
      void utils.groups.balances.invalidate()
      void utils.groups.activities.invalidate()
      void utils.groups.stats.invalidate()
      void utils.groups.receipts.list.invalidate({ groupId })
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () =>
      navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [groupId, utils])

  useEffect(() => {
    if (data && !data.group) {
      toast({
        description: t('text'),
        variant: 'destructive',
      })
    }
  }, [data])

  const props =
    isLoading || !data?.group
      ? { isLoading: true as const, groupId, group: undefined }
      : { isLoading: false as const, groupId, group: data.group }

  if (isLoading) {
    return (
      <CurrentGroupProvider {...props}>
        <GroupHeader />
        {children}
      </CurrentGroupProvider>
    )
  }

  return (
    <CurrentGroupProvider {...props}>
      <GroupHeader />
      <DeleteGroupNotice />
      {children}
      <SaveGroupLocally />
    </CurrentGroupProvider>
  )
}
