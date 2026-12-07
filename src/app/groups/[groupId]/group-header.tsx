'use client'

import { GroupTabs } from '@/app/groups/[groupId]/group-tabs'
import { ShareButton } from '@/app/groups/[groupId]/share-button'
import { Skeleton } from '@/components/ui/skeleton'
import { Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useCurrentGroup } from './current-group-context'
import { GroupAccountControl } from './group-account-control'

export const GroupHeader = () => {
  const { isLoading, groupId, group } = useCurrentGroup()
  const t = useTranslations('Groups')
  const accountText = useTranslations('Account')
  const member = group?.participants.find(
    ({ id }) => id === group.viewerParticipantId,
  )

  return (
    <div className="group-banner app-panel flex min-w-0 flex-col gap-2.5 p-3 sm:gap-5 sm:p-5">
      <div className="flex items-center gap-3 p-1 sm:gap-4 sm:p-2">
        <div
          className="grid size-11 shrink-0 place-items-center rounded-xl icon-tile sm:size-13"
          aria-hidden
        >
          <Users className="size-5 sm:size-6" />
        </div>
        <div className="min-w-0 flex-1">
          {isLoading ? (
            <Skeleton className="h-6 w-32 max-w-full" />
          ) : (
            <h1 className="text-xl font-bold tracking-tight wrap-anywhere sm:text-3xl">
              <Link href={`/groups/${groupId}`}>{group.name}</Link>
            </h1>
          )}
          {group && (
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              {t('participantCount', { count: group.participants.length })}
              {member && (
                <span className="block wrap-anywhere">
                  {accountText('participatingAs', { name: member.name })}
                </span>
              )}
            </p>
          )}
        </div>
        {group && <ShareButton group={group} />}
      </div>
      <GroupTabs groupId={groupId} />
      <GroupAccountControl />
    </div>
  )
}
