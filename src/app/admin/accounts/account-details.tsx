import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MIN_ACCOUNT_PASSWORD_LENGTH } from '@/lib/account-password'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { ChevronRight } from 'lucide-react'
import { getFormatter, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { AccountInvitationForm } from './account-invitation-form'
import { AccountStatus } from './account-status'
import { ManagementPagination } from './management-pagination'

const pageSize = 25

export async function AccountDetails({
  username,
  page,
}: {
  username: string
  page: number
}) {
  const now = new Date()
  const availableMembership = { participant: { group: availableGroupWhere() } }
  const [t, accountText, format, account] = await Promise.all([
    getTranslations('Admin.Accounts'),
    getTranslations('Account'),
    getFormatter(),
    prisma.account.findUnique({
      where: { username },
      select: {
        username: true,
        createdAt: true,
        setupTokenExpiresAt: true,
        _count: {
          select: {
            sessions: { where: { expiresAt: { gt: now } } },
            memberships: { where: availableMembership },
          },
        },
        memberships: {
          where: availableMembership,
          orderBy: [
            { participant: { group: { name: 'asc' } } },
            { groupId: 'asc' },
          ],
          skip: (page - 1) * pageSize,
          take: pageSize + 1,
          select: {
            participant: {
              select: {
                name: true,
                group: { select: { id: true, name: true, deleteAt: true } },
              },
            },
          },
        },
      },
    }),
  ])
  if (!account) return <p role="status">{t('status.notFound')}</p>
  const { setupTokenExpiresAt, _count, memberships } = account
  const pageUrl = (page: number) =>
    `/admin/accounts?user=${username}&page=${page}`

  return (
    <>
      <section className="app-panel space-y-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold wrap-anywhere">
            {account.username}
          </h2>
          <AccountStatus expiresAt={setupTokenExpiresAt} now={now} />
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          <div>
            <dt className="text-muted-foreground">{t('createdAt')}</dt>
            <dd>
              {format.dateTime(account.createdAt, { dateStyle: 'medium' })}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('groupDirectory')}</dt>
            <dd>{format.number(_count.memberships)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('activeSessions')}</dt>
            <dd>{format.number(_count.sessions)}</dd>
          </div>
          {setupTokenExpiresAt && setupTokenExpiresAt > now && (
            <div>
              <dt className="text-muted-foreground">{t('inviteExpires')}</dt>
              <dd>{format.relativeTime(setupTokenExpiresAt, now)}</dd>
            </div>
          )}
        </dl>
      </section>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <section className="app-panel overflow-hidden">
          <h2 className="border-b px-4 py-3 text-lg font-semibold sm:px-6">
            {t('memberships')}
          </h2>
          {memberships.length ? (
            <ul className="divide-y">
              {memberships.slice(0, pageSize).map(({ participant }) => (
                <li key={participant.group.id}>
                  <Link
                    href={`/admin/accounts?group=${participant.group.id}`}
                    className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-accent/60 sm:px-6"
                  >
                    <span className="min-w-0 space-y-1">
                      <span className="block font-medium wrap-anywhere">
                        {participant.group.name}
                      </span>
                      <span className="block text-xs text-muted-foreground wrap-anywhere">
                        {t('memberAs', { name: participant.name })}
                        {participant.group.deleteAt &&
                          ` · ${t('groupClosing')}`}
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
              {t('noMemberships')}
            </p>
          )}
          <ManagementPagination
            label={t('memberships')}
            previous={page > 1 ? pageUrl(page - 1) : undefined}
            next={
              page < 9999 && memberships.length > pageSize
                ? pageUrl(page + 1)
                : undefined
            }
          />
        </section>

        {setupTokenExpiresAt ? (
          <AccountInvitationForm username={account.username} />
        ) : (
          <section className="app-panel space-y-4 p-4 sm:p-6">
            <h2 className="text-lg font-semibold">{t('accountActions')}</h2>
            <details className="space-y-3">
              <summary className="cursor-pointer font-medium">
                {t('resetPassword')}
              </summary>
              <p className="text-sm text-muted-foreground">{t('resetHint')}</p>
              <form
                method="post"
                action="/api/admin/accounts"
                className="space-y-3"
              >
                <input type="hidden" name="intent" value="reset" />
                <input type="hidden" name="username" value={account.username} />
                <div className="space-y-2">
                  <Label htmlFor="reset-password">
                    {accountText('newPassword')}
                  </Label>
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
            </details>
            {_count.sessions > 0 && (
              <details className="space-y-3 border-t pt-3">
                <summary className="cursor-pointer font-medium">
                  {t('revokeSessions')}
                </summary>
                <p className="text-sm text-muted-foreground">
                  {t('revokeHint')}
                </p>
                <form method="post" action="/api/admin/accounts">
                  <input type="hidden" name="intent" value="revokeSessions" />
                  <input
                    type="hidden"
                    name="username"
                    value={account.username}
                  />
                  <Button type="submit" variant="outline">
                    {t('revokeSessions')}
                  </Button>
                </form>
              </details>
            )}
          </section>
        )}
      </div>
    </>
  )
}
