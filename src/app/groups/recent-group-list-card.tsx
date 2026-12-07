import {
  archiveGroup,
  deleteRecentGroup,
  RecentGroup,
  starGroup,
  unarchiveGroup,
  unstarGroup,
} from '@/app/groups/recent-groups-helpers'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useToast } from '@/components/ui/use-toast'
import { cn, formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import {
  ArrowRight,
  CalendarDays,
  MoreHorizontal,
  Star,
  Users,
} from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import type { DashboardBalance } from './use-dashboard-balances'

export function RecentGroupListCard({
  group,
  groupDetail,
  balance,
  needsParticipant,
  isSaved,
  isStarred,
  isArchived,
  refreshGroupsFromStorage,
}: {
  group: RecentGroup
  groupDetail?: AppRouterOutput['groups']['list']['groups'][number]
  balance?: DashboardBalance
  needsParticipant: boolean
  isSaved: boolean
  isStarred: boolean
  isArchived: boolean
  refreshGroupsFromStorage: () => void
}) {
  const locale = useLocale()
  const toast = useToast()
  const t = useTranslations('Groups')
  const balanceText = useTranslations('Groups.GlobalBalance')
  const name = groupDetail?.name ?? group.name

  return (
    <li className="app-panel group relative flex min-w-0 flex-col gap-4 p-4 transition-colors hover:border-primary/40 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl icon-tile">
          <Users className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 self-center">
          <h3 className="font-semibold leading-snug tracking-tight wrap-anywhere sm:text-lg">
            <Link
              href={`/groups/${group.id}`}
              className="after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
            >
              {name}
            </Link>
          </h3>
        </div>
        <div className="relative z-10 -me-1 -mt-1 flex shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="size-9"
            aria-label={t('favorite')}
            aria-pressed={isStarred}
            onClick={() => {
              if (isStarred) {
                unstarGroup(group.id)
              } else {
                starGroup(group.id)
                unarchiveGroup(group.id)
              }
              refreshGroupsFromStorage()
            }}
          >
            <Star
              className={cn(
                'size-4',
                isStarred
                  ? 'fill-amber-400 text-amber-600 dark:text-amber-400'
                  : 'text-muted-foreground',
              )}
              aria-hidden
            />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-9 text-muted-foreground"
                aria-label={t('groupActions', { group: name })}
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!isSaved && (
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => {
                    deleteRecentGroup(group)
                    refreshGroupsFromStorage()

                    toast.toast({
                      title: t('RecentRemovedToast.title'),
                      description: t('RecentRemovedToast.description'),
                    })
                  }}
                >
                  {t('removeRecent')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => {
                  if (isArchived) {
                    unarchiveGroup(group.id)
                  } else {
                    archiveGroup(group.id)
                    unstarGroup(group.id)
                  }
                  refreshGroupsFromStorage()
                }}
              >
                {t(isArchived ? 'unarchive' : 'archive')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {balance ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl bg-muted/50 px-3 py-2">
          <span className="text-sm text-muted-foreground">
            {balance.amount === 0
              ? t('groupBalance.title')
              : balanceText(balance.amount > 0 ? 'owedToYou' : 'youOwe')}
          </span>
          <span
            className={cn(
              'font-semibold tabular-nums wrap-anywhere',
              balance.amount > 0 && 'amount-positive',
              balance.amount < 0 && 'amount-negative',
            )}
          >
            {balance.amount === 0
              ? t('groupBalance.settled')
              : formatCurrency(
                  getCurrencyFromGroup(balance),
                  Math.abs(balance.amount),
                  locale,
                )}
          </span>
        </div>
      ) : needsParticipant ? (
        <p className="text-xs text-muted-foreground">
          {t('groupBalance.noParticipant')}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
        {groupDetail && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-3.5" aria-hidden />
              {t('participantCount', {
                count: groupDetail._count.participants,
              })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-3.5" aria-hidden />
              <time dateTime={new Date(groupDetail.createdAt).toISOString()}>
                {new Date(groupDetail.createdAt).toLocaleDateString(locale, {
                  dateStyle: 'medium',
                })}
              </time>
            </span>
          </div>
        )}
        <ArrowRight
          className="ms-auto size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary rtl:rotate-180"
          aria-hidden
        />
      </div>
    </li>
  )
}
