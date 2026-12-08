import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { effectiveBaseUrl } from '@/lib/env'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'

export async function GroupDetails({ groupId }: { groupId: string }) {
  const [t, accountText, group] = await Promise.all([
    getTranslations('Admin.Accounts'),
    getTranslations('Account'),
    prisma.group.findUnique({
      where: { id: groupId, ...availableGroupWhere() },
      select: {
        id: true,
        name: true,
        deleteAt: true,
        participants: {
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            membership: { select: { account: { select: { username: true } } } },
          },
        },
      },
    }),
  ])
  if (!group) return <p role="status">{t('status.unavailable')}</p>

  const linked = group.participants.filter(({ membership }) => membership)
  const unlinked = group.participants.filter(({ membership }) => !membership)
  const canManage = !group.deleteAt
  const path = `/groups/${group.id}/expenses`

  return (
    <>
      <section className="app-panel space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold wrap-anywhere">
              {group.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t('participantCount', { count: group.participants.length })} ·{' '}
              {t('linkedCount', { count: linked.length })}
            </p>
            {!canManage && (
              <p className="text-sm text-muted-foreground">
                {t('groupClosing')}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={path}>{t('openGroup')}</Link>
            </Button>
            <CopyButton
              text={new URL(path, effectiveBaseUrl).href}
              title={t('copyGroup')}
            />
          </div>
        </div>
        <ul className="divide-y border-t">
          {group.participants.map(({ id, name, membership }) => (
            <li
              key={id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm wrap-anywhere"
            >
              <span className="font-medium">{name}</span>
              {membership ? (
                <Link
                  className="text-primary underline-offset-4 hover:underline"
                  href={`/admin/accounts?user=${membership.account.username}`}
                >
                  {membership.account.username}
                </Link>
              ) : (
                <span className="text-muted-foreground">{t('unlinked')}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {canManage && (
        <section className="app-panel space-y-4 p-4 sm:p-6">
          <h2 className="text-lg font-semibold">{t('link')}</h2>
          {unlinked.length > 0 ? (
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
        </section>
      )}
      {canManage && !!unlinked.length && !!linked.length && (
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
    </>
  )
}
