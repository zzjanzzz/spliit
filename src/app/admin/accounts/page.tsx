import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MIN_ACCOUNT_PASSWORD_LENGTH } from '@/lib/account-password'
import { hasAdminSession } from '@/lib/admin-session'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { prisma } from '@/lib/prisma'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AccountInvitationForm } from './account-invitation-form'

export const metadata = { robots: { index: false, follow: false } }

export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; status?: string; page?: string }>
}) {
  if (!(await hasAdminSession())) redirect('/admin')
  const [t, accountText, params] = await Promise.all([
    getTranslations('Admin.Accounts'),
    getTranslations('Account'),
    searchParams,
  ])
  const size = 25
  const page =
    typeof params.page === 'string' && /^[1-9]\d{0,3}$/.test(params.page)
      ? Number(params.page)
      : 1
  const groupId =
    typeof params.group === 'string' && isDocumentGroupId(params.group)
      ? params.group
      : undefined
  const [accounts, group] = await Promise.all([
    prisma.account.findMany({
      orderBy: { username: 'asc' },
      select: {
        username: true,
        setupTokenExpiresAt: true,
        _count: { select: { memberships: true } },
      },
      skip: (page - 1) * size,
      take: size + 1,
    }),
    groupId
      ? prisma.group.findUnique({
          where: { id: groupId, deleteAt: null },
          select: {
            id: true,
            name: true,
            participants: {
              orderBy: { name: 'asc' },
              select: {
                id: true,
                name: true,
                membership: {
                  select: { account: { select: { username: true } } },
                },
              },
            },
          },
        })
      : null,
  ])
  const statuses = [
    'invalidUsername',
    'notFound',
    'invalidPassword',
    'reset',
    'pendingReset',
    'linked',
    'conflict',
    'merged',
    'mergeConflict',
    'mergeBlocked',
    'unavailable',
    'invalid',
    'full',
  ] as const
  const status = statuses.find((value) => value === params.status)
  const success =
    status === 'reset' || status === 'linked' || status === 'merged'
  const pageUrl = (page: number) =>
    `/admin/accounts?page=${page}${groupId ? `&group=${groupId}` : ''}`
  const unlinked = group?.participants.filter(({ membership }) => !membership)
  const linked = group?.participants.filter(({ membership }) => membership)

  return (
    <main className="app-shell max-w-3xl space-y-5 py-6 sm:py-10">
      <Link
        href="/admin"
        className="inline-block text-sm underline underline-offset-4"
      >
        {t('back')}
      </Link>
      <h1 className="page-heading">{t('title')}</h1>
      {status && (
        <p
          role={success ? 'status' : 'alert'}
          className={success ? undefined : 'text-destructive'}
        >
          {t(`status.${status}`, { min: MIN_ACCOUNT_PASSWORD_LENGTH })}
        </p>
      )}
      <AccountInvitationForm />
      {group && (
        <section className="app-panel space-y-4 p-4 sm:p-6">
          <h2 className="text-lg font-semibold">
            {t('group', { name: group.name })}
          </h2>
          {unlinked?.length ? (
            <form
              method="post"
              action="/api/admin/accounts"
              className="space-y-3"
            >
              <input type="hidden" name="intent" value="link" />
              <input type="hidden" name="groupId" value={group.id} />
              <div className="space-y-2">
                <Label htmlFor="link-participant">{t('participant')}</Label>
                <select
                  id="link-participant"
                  name="participantId"
                  className="h-11 w-full rounded-lg border border-input bg-background px-2 text-base"
                  required
                >
                  {unlinked.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="link-username">{accountText('username')}</Label>
                <Input
                  id="link-username"
                  name="username"
                  autoCapitalize="none"
                  maxLength={32}
                  required
                />
              </div>
              <Button type="submit">{t('link')}</Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">{t('noUnlinked')}</p>
          )}
          <ul className="space-y-1">
            {group.participants.flatMap(({ id, name, membership }) =>
              membership
                ? [
                    <li key={id} className="text-sm wrap-anywhere">
                      {name} · {membership.account.username}
                    </li>,
                  ]
                : [],
            )}
          </ul>
        </section>
      )}
      {group && !!unlinked?.length && !!linked?.length && (
        <section className="app-panel space-y-3 p-4 sm:p-6">
          <h2 className="text-lg font-semibold">{t('mergeTitle')}</h2>
          <p className="text-sm text-muted-foreground">
            {t('mergeDescription')}
          </p>
          <form
            method="post"
            action="/api/admin/accounts"
            className="space-y-3"
          >
            <input type="hidden" name="intent" value="merge" />
            <input type="hidden" name="groupId" value={group.id} />
            <div className="space-y-2">
              <Label htmlFor="merge-source">{t('mergeSource')}</Label>
              <select
                id="merge-source"
                name="sourceId"
                className="h-11 w-full rounded-lg border border-input bg-background px-2 text-base"
                defaultValue=""
                required
              >
                <option value="" disabled>
                  {t('mergeChoose')}
                </option>
                {linked.map(({ id, name, membership }) => (
                  <option value={id} key={id}>
                    {name} · {membership?.account.username}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="merge-keep">{t('mergeKeep')}</Label>
              <select
                id="merge-keep"
                name="keepId"
                className="h-11 w-full rounded-lg border border-input bg-background px-2 text-base"
                defaultValue=""
                required
              >
                <option value="" disabled>
                  {t('mergeChoose')}
                </option>
                {unlinked.map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="confirmMerge"
                value="yes"
                required
                className="mt-0.5 size-4 shrink-0"
              />
              {t('mergeConfirm')}
            </label>
            <Button type="submit" variant="outline">
              {t('mergeTitle')}
            </Button>
          </form>
        </section>
      )}
      <section className="app-panel space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-semibold">{t('resetPassword')}</h2>
        <p className="text-sm text-muted-foreground">{t('resetHint')}</p>
        <form method="post" action="/api/admin/accounts" className="space-y-3">
          <input type="hidden" name="intent" value="reset" />
          {groupId && <input type="hidden" name="groupId" value={groupId} />}
          <div className="space-y-2">
            <Label htmlFor="reset-username">{accountText('username')}</Label>
            <Input
              id="reset-username"
              name="username"
              autoCapitalize="none"
              maxLength={32}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="reset-password">{accountText('newPassword')}</Label>
            <Input
              id="reset-password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={MIN_ACCOUNT_PASSWORD_LENGTH}
              maxLength={256}
              required
            />
            <p className="text-sm text-muted-foreground">
              {accountText('passwordHint', {
                min: MIN_ACCOUNT_PASSWORD_LENGTH,
              })}
            </p>
          </div>
          <Button type="submit" variant="outline">
            {t('resetPassword')}
          </Button>
        </form>
      </section>
      <section className="app-panel space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-semibold">{t('registered')}</h2>
        {accounts.length ? (
          <ul className="divide-y">
            {accounts
              .slice(0, size)
              .map(({ username, setupTokenExpiresAt, _count }) => (
                <li
                  className="flex flex-wrap justify-between gap-x-2 py-2"
                  key={username}
                >
                  <span className="font-medium">
                    {username}
                    {setupTokenExpiresAt && (
                      <span className="ms-2 text-sm font-normal text-muted-foreground">
                        {t('setupPending')}
                      </span>
                    )}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('groupCount', { count: _count.memberships })}
                  </span>
                </li>
              ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        )}
        {(page > 1 || accounts.length > size) && (
          <nav className="flex gap-2" aria-label={t('registered')}>
            {page > 1 && (
              <Button asChild variant="outline">
                <Link href={pageUrl(page - 1)}>{t('previous')}</Link>
              </Button>
            )}
            {accounts.length > size && page < 9999 && (
              <Button asChild variant="outline">
                <Link href={pageUrl(page + 1)}>{t('next')}</Link>
              </Button>
            )}
          </nav>
        )}
      </section>
    </main>
  )
}
