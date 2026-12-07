'use client'

import { AddGroupByUrlButton } from '@/app/groups/add-group-by-url-button'
import {
  forgetGroups,
  getArchivedGroups,
  getRecentGroups,
  getStarredGroups,
  RecentGroups,
} from '@/app/groups/recent-groups-helpers'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getGroups } from '@/lib/api'
import { MAX_GROUPS_PER_QUERY } from '@/lib/group-query-limits'
import { trpc } from '@/trpc/client'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { Archive, CloudOff, ShieldCheck, Star, Users } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import {
  PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { GlobalBalanceCard } from './global-balance-card'
import { RecentGroupListCard } from './recent-group-list-card'

export type RecentGroupsState =
  | { status: 'pending' }
  | {
      status: 'partial'
      groups: RecentGroups
      starredGroups: string[]
      archivedGroups: string[]
    }
  | {
      status: 'complete'
      groups: RecentGroups
      groupsDetails: Awaited<ReturnType<typeof getGroups>>
      starredGroups: string[]
      archivedGroups: string[]
    }

function sortGroups({
  groups,
  starredGroups,
  archivedGroups,
}: {
  groups: RecentGroups
  starredGroups: string[]
  archivedGroups: string[]
}) {
  const starredGroupInfo = []
  const groupInfo = []
  const archivedGroupInfo = []
  for (const group of groups) {
    if (starredGroups.includes(group.id)) {
      starredGroupInfo.push(group)
    } else if (archivedGroups.includes(group.id)) {
      archivedGroupInfo.push(group)
    } else {
      groupInfo.push(group)
    }
  }
  return {
    starredGroupInfo,
    groupInfo,
    archivedGroupInfo,
  }
}

export function RecentGroupList() {
  const [state, setState] = useState<RecentGroupsState>({ status: 'pending' })

  const loadGroups = useCallback(() => {
    const groupsInStorage = getRecentGroups()
    const starredGroups = getStarredGroups()
    const archivedGroups = getArchivedGroups()
    setState({
      status: 'partial',
      groups: groupsInStorage,
      starredGroups,
      archivedGroups,
    })
  }, [])

  useEffect(() => {
    loadGroups()
  }, [loadGroups])

  if (state.status === 'pending') {
    return (
      <GroupsPage reload={loadGroups}>
        <GroupsLoading />
      </GroupsPage>
    )
  }

  return (
    <RecentGroupList_
      groups={state.groups}
      starredGroups={state.starredGroups}
      archivedGroups={state.archivedGroups}
      refreshGroupsFromStorage={loadGroups}
    />
  )
}

function RecentGroupList_({
  groups,
  starredGroups,
  archivedGroups,
  refreshGroupsFromStorage,
}: {
  groups: RecentGroups
  starredGroups: string[]
  archivedGroups: string[]
  refreshGroupsFromStorage: () => void
}) {
  const t = useTranslations('Groups')
  const groupIds = useMemo(
    () => groups.map((group) => group.id).slice(0, MAX_GROUPS_PER_QUERY),
    [groups],
  )
  const { data, isLoading, isError, refetch } = trpc.groups.list.useQuery({
    groupIds,
  })

  // Groups that were requested but not returned have been deleted: forget
  // them. Only the requested ones can be judged, as the query is capped.
  useEffect(() => {
    if (!data) return
    const foundGroupIds = new Set(data.groups.map((group) => group.id))
    const deletedGroupIds = groupIds.filter((id) => !foundGroupIds.has(id))
    if (deletedGroupIds.length === 0) return
    forgetGroups(deletedGroupIds)
    refreshGroupsFromStorage()
  }, [data, groupIds, refreshGroupsFromStorage])

  if (isError) {
    return (
      <GroupsPage reload={refreshGroupsFromStorage}>
        <div className="app-panel space-y-3 p-5 text-sm sm:p-6" role="alert">
          <p className="text-muted-foreground">{t('loadError')}</p>
          <Button variant="outline" onClick={() => refetch()}>
            {t('retry')}
          </Button>
        </div>
      </GroupsPage>
    )
  }

  if (isLoading || !data) {
    return (
      <GroupsPage reload={refreshGroupsFromStorage}>
        <GroupsLoading />
      </GroupsPage>
    )
  }

  if (data.groups.length === 0) {
    return (
      <GroupsPage reload={refreshGroupsFromStorage}>
        <div className="app-panel flex flex-col items-center gap-4 px-5 py-12 text-center sm:py-16">
          <div
            className="grid size-14 place-items-center rounded-2xl icon-tile"
            aria-hidden
          >
            <Users className="size-6" />
          </div>
          <div className="max-w-xs space-y-1.5">
            <p className="font-semibold">{t('NoRecent.description')}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t('NoRecent.joinExisting')}
            </p>
          </div>
        </div>
      </GroupsPage>
    )
  }

  const { starredGroupInfo, groupInfo, archivedGroupInfo } = sortGroups({
    groups,
    starredGroups,
    archivedGroups,
  })

  return (
    <GroupsPage reload={refreshGroupsFromStorage}>
      <GlobalBalanceCard groups={groups} />

      {starredGroupInfo.length > 0 && (
        <section className="space-y-3" aria-labelledby="starred-groups">
          <h2
            id="starred-groups"
            className="flex items-center gap-2 text-lg font-semibold tracking-tight"
          >
            <Star
              className="size-4 text-amber-600 dark:text-amber-400"
              aria-hidden
            />
            {t('starred')}
          </h2>
          <GroupList
            groups={starredGroupInfo}
            groupDetails={data.groups}
            archivedGroups={archivedGroups}
            starredGroups={starredGroups}
            refreshGroupsFromStorage={refreshGroupsFromStorage}
          />
        </section>
      )}

      {groupInfo.length > 0 && (
        <section className="space-y-3" aria-labelledby="recent-groups">
          <h2
            id="recent-groups"
            className="text-lg font-semibold tracking-tight"
          >
            {t('recent')}
          </h2>
          <GroupList
            groups={groupInfo}
            groupDetails={data.groups}
            archivedGroups={archivedGroups}
            starredGroups={starredGroups}
            refreshGroupsFromStorage={refreshGroupsFromStorage}
          />
        </section>
      )}

      {archivedGroupInfo.length > 0 && (
        <section className="space-y-3" aria-labelledby="archived-groups">
          <h2
            id="archived-groups"
            className="flex items-center gap-2 text-lg font-semibold tracking-tight text-muted-foreground"
          >
            <Archive className="size-4" aria-hidden />
            {t('archived')}
          </h2>
          <div>
            <GroupList
              groups={archivedGroupInfo}
              groupDetails={data.groups}
              archivedGroups={archivedGroups}
              starredGroups={starredGroups}
              refreshGroupsFromStorage={refreshGroupsFromStorage}
            />
          </div>
        </section>
      )}
    </GroupsPage>
  )
}

function GroupList({
  groups,
  groupDetails,
  starredGroups,
  archivedGroups,
  refreshGroupsFromStorage,
}: {
  groups: RecentGroups
  groupDetails?: AppRouterOutput['groups']['list']['groups']
  starredGroups: string[]
  archivedGroups: string[]
  refreshGroupsFromStorage: () => void
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
      {groups.map((group) => (
        <RecentGroupListCard
          key={group.id}
          group={group}
          groupDetail={groupDetails?.find(
            (groupDetail) => groupDetail.id === group.id,
          )}
          isStarred={starredGroups.includes(group.id)}
          isArchived={archivedGroups.includes(group.id)}
          refreshGroupsFromStorage={refreshGroupsFromStorage}
        />
      ))}
    </ul>
  )
}

function GroupsLoading() {
  const t = useTranslations('Groups')
  return (
    <div role="status" className="grid gap-3 sm:grid-cols-2 sm:gap-4">
      <span className="sr-only">{t('loadingRecent')}</span>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="app-panel space-y-4 p-5" aria-hidden>
          <div className="flex items-center gap-3">
            <Skeleton className="size-11 rounded-xl" />
            <Skeleton className="h-5 w-36" />
          </div>
          <Skeleton className="h-3 w-44 max-w-full" />
        </div>
      ))}
    </div>
  )
}

function GroupsPage({
  children,
  reload,
}: PropsWithChildren<{ reload: () => void }>) {
  const t = useTranslations('Groups')
  const admin = useTranslations('Admin')
  const offline = useTranslations('Pwa')
  const locale = useLocale()
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <h1 className="page-heading">{t('myGroups')}</h1>
        <div className="flex min-w-0 flex-wrap gap-2">
          <AddGroupByUrlButton reload={reload} />
          <Button asChild variant="outline">
            <a href={`/offline-expenses.html?lang=${locale}`}>
              <CloudOff className="size-4 text-muted-foreground" aria-hidden />
              {offline('capture')}
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin" className="gap-2">
              <ShieldCheck
                className="size-4 text-muted-foreground"
                aria-hidden
              />
              {admin('link')}
            </Link>
          </Button>
        </div>
      </div>
      <div className="space-y-7 sm:space-y-8">{children}</div>
    </>
  )
}
