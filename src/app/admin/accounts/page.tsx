import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Prisma } from '@/generated/prisma/client'
import {
  MIN_ACCOUNT_PASSWORD_LENGTH,
  normalizeUsername,
} from '@/lib/account-password'
import { hasAdminSession } from '@/lib/admin-session'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { ChevronRight, Search } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AccountDetails } from './account-details'
import { AccountInvitationForm } from './account-invitation-form'
import { AccountStatus } from './account-status'
import { GroupDetails } from './group-details'
import { ManagementPagination } from './management-pagination'

export const metadata = { robots: { index: false, follow: false } }

const pageSize = 25
const accountStates = ['all', 'active', 'pending', 'expired'] as const
const statusKeys = [
  'invalidUsername',
  'notFound',
  'invalidPassword',
  'reset',
  'pendingReset',
  'sessionsRevoked',
  'linked',
  'conflict',
  'merged',
  'mergeConflict',
  'mergeBlocked',
  'unavailable',
  'invalid',
  'full',
] as const

export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (!(await hasAdminSession())) redirect('/admin')
  const [t, params] = await Promise.all([
    getTranslations('Admin.Accounts'),
    searchParams,
  ])
  const page =
    typeof params.page === 'string' && /^[1-9]\d{0,3}$/.test(params.page)
      ? Number(params.page)
      : 1
  const groupId =
    typeof params.group === 'string' && isDocumentGroupId(params.group)
      ? params.group
      : null
  const username =
    typeof params.user === 'string' ? normalizeUsername(params.user) : null
  const groupsView = !!groupId || (!username && params.view === 'groups')
  const status = statusKeys.find((value) => value === params.status)
  const success =
    status === 'reset' ||
    status === 'linked' ||
    status === 'merged' ||
    status === 'sessionsRevoked'

  return (
    <main className="app-shell max-w-5xl space-y-5 py-6 sm:py-10">
      <header className="space-y-3">
        <Link
          href="/admin"
          className="inline-block text-sm underline underline-offset-4"
        >
          {t('back')}
        </Link>
        <h1 className="page-heading">{t('title')}</h1>
        <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
          <Button asChild variant={groupsView ? 'outline' : 'secondary'}>
            <Link
              href="/admin/accounts"
              aria-current={!groupsView ? 'page' : undefined}
            >
              {t('accountDirectory')}
            </Link>
          </Button>
          <Button asChild variant={groupsView ? 'secondary' : 'outline'}>
            <Link
              href="/admin/accounts?view=groups"
              aria-current={groupsView ? 'page' : undefined}
            >
              {t('groupDirectory')}
            </Link>
          </Button>
        </nav>
      </header>
      {status && (
        <p
          role={success ? 'status' : 'alert'}
          className={success ? 'text-sm' : 'text-sm text-destructive'}
        >
          {t(`status.${status}`, { min: MIN_ACCOUNT_PASSWORD_LENGTH })}
        </p>
      )}
      {groupId ? (
        <GroupDetails key={groupId} groupId={groupId} />
      ) : username ? (
        <AccountDetails key={username} username={username} page={page} />
      ) : (
        <Directory
          groupsView={groupsView}
          page={page}
          query={
            typeof params.q === 'string'
              ? params.q.trim().replaceAll('\0', '').slice(0, 80)
              : ''
          }
          state={
            accountStates.find((option) => option === params.state) ?? 'all'
          }
        />
      )}
    </main>
  )
}

async function Directory({
  groupsView,
  page,
  query,
  state,
}: {
  groupsView: boolean
  page: number
  query: string
  state: (typeof accountStates)[number]
}) {
  const t = await getTranslations('Admin.Accounts')
  const now = new Date()
  const filters = {
    all: {},
    active: { setupTokenExpiresAt: null },
    pending: { setupTokenExpiresAt: { gt: now } },
    expired: { setupTokenExpiresAt: { lte: now } },
  } satisfies Record<(typeof accountStates)[number], Prisma.AccountWhereInput>
  const groups = groupsView
    ? await prisma.group.findMany({
        where: {
          ...availableGroupWhere(),
          ...(query && {
            AND: [
              {
                OR: [
                  { name: { contains: query, mode: 'insensitive' } },
                  { id: query },
                ],
              },
            ],
          }),
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          deleteAt: true,
          _count: { select: { participants: true } },
        },
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      })
    : []
  const accounts = groupsView
    ? []
    : await prisma.account.findMany({
        where: {
          ...filters[state],
          ...(query && { username: { contains: query, mode: 'insensitive' } }),
        },
        orderBy: { username: 'asc' },
        select: {
          username: true,
          setupTokenExpiresAt: true,
          _count: {
            select: {
              memberships: {
                where: { participant: { group: availableGroupWhere() } },
              },
              sessions: { where: { expiresAt: { gt: now } } },
            },
          },
        },
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      })
  const title = t(groupsView ? 'groupDirectory' : 'accountDirectory')
  const pageUrl = (page: number) => {
    const params = new URLSearchParams({ page: String(page) })
    if (groupsView) params.set('view', 'groups')
    if (query) params.set('q', query)
    if (!groupsView && state !== 'all') params.set('state', state)
    return `/admin/accounts?${params}`
  }

  return (
    <div
      className={
        groupsView
          ? 'space-y-4'
          : 'grid items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]'
      }
    >
      <section className="app-panel overflow-hidden">
        <div className="space-y-3 border-b p-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{title}</h2>
            <Link
              href={groupsView ? '/admin/groups/new' : '#invite-account'}
              className={
                groupsView
                  ? 'text-sm text-primary hover:underline'
                  : 'text-sm text-primary hover:underline lg:hidden'
              }
            >
              {t(groupsView ? 'newGroup' : 'inviteTitle')}
            </Link>
          </div>
          <form
            action="/admin/accounts"
            method="get"
            className="flex flex-wrap items-end gap-2"
          >
            {groupsView && <input type="hidden" name="view" value="groups" />}
            <div className="min-w-[10rem] flex-1 space-y-2">
              <Label htmlFor="admin-directory-search">
                {t(groupsView ? 'searchGroups' : 'searchAccounts')}
              </Label>
              <Input
                key={query}
                id="admin-directory-search"
                type="search"
                name="q"
                defaultValue={query}
                maxLength={80}
              />
            </div>
            {!groupsView && (
              <div className="space-y-2">
                <Label htmlFor="admin-account-state">{t('filterState')}</Label>
                <select
                  key={state}
                  id="admin-account-state"
                  name="state"
                  defaultValue={state}
                  className="h-9 max-w-full rounded-lg border border-input bg-background px-2 text-sm"
                >
                  {accountStates.map((option) => (
                    <option key={option} value={option}>
                      {t(`state.${option}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Button type="submit" variant="outline">
              <Search aria-hidden />
              {t('search')}
            </Button>
          </form>
        </div>

        {groups.length + accounts.length > 0 ? (
          <ul className="divide-y">
            {groups.slice(0, pageSize).map((group) => (
              <li key={group.id}>
                <Link
                  href={`/admin/accounts?group=${group.id}`}
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-accent/60 sm:px-6"
                >
                  <span className="min-w-0 space-y-1">
                    <span className="block font-medium wrap-anywhere">
                      {group.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t('participantCount', {
                        count: group._count.participants,
                      })}
                      {group.deleteAt && ` · ${t('groupClosing')}`}
                    </span>
                  </span>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
            {accounts
              .slice(0, pageSize)
              .map(({ username, setupTokenExpiresAt, _count }) => (
                <li key={username}>
                  <Link
                    href={`/admin/accounts?user=${username}`}
                    className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-accent/60 sm:px-6"
                  >
                    <span className="min-w-0 space-y-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium wrap-anywhere">
                          {username}
                        </span>
                        <AccountStatus
                          expiresAt={setupTokenExpiresAt}
                          now={now}
                        />
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {t('groupCount', { count: _count.memberships })} ·{' '}
                        {t('sessionCount', { count: _count.sessions })}
                      </span>
                    </span>
                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
          </ul>
        ) : (
          <p className="px-4 py-4 text-sm text-muted-foreground sm:px-6">
            {t(groupsView ? 'noGroupsFound' : 'noAccountsFound')}
          </p>
        )}
        <ManagementPagination
          label={title}
          previous={page > 1 ? pageUrl(page - 1) : undefined}
          next={
            page < 9999 && groups.length + accounts.length > pageSize
              ? pageUrl(page + 1)
              : undefined
          }
        />
      </section>
      {!groupsView && <AccountInvitationForm />}
    </div>
  )
}
