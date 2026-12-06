import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { hasAdminSession } from '@/lib/admin-session'
import { effectiveBaseUrl, env } from '@/lib/env'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { getFormatter, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { AdminReceiptQueue } from './receipt-queue'

const pageSize = 25

export async function generateMetadata() {
  const t = await getTranslations('Admin')
  return { title: t('title'), robots: { index: false, follow: false } }
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{
    signin?: string | string[]
    page?: string | string[]
  }>
}) {
  const t = await getTranslations('Admin')
  const { signin, page } = await searchParams

  if (!(await hasAdminSession())) {
    return (
      <main className="mx-auto w-full max-w-sm px-4 py-10 sm:px-6">
        <section className="space-y-5 rounded-lg border bg-card p-5 text-card-foreground sm:p-6">
          <h1 className="text-2xl font-semibold">{t('signin')}</h1>
          {env.SPLIIT_ADMIN_PASSWORD ? (
            <form
              method="post"
              action="/api/admin/session"
              className="space-y-4"
            >
              <div className="space-y-2">
                <Label htmlFor="admin-username">{t('username')}</Label>
                <Input
                  id="admin-username"
                  name="username"
                  autoComplete="username"
                  maxLength={64}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin-password">{t('password')}</Label>
                <Input
                  type="password"
                  id="admin-password"
                  name="password"
                  autoComplete="current-password"
                  maxLength={256}
                  required
                />
              </div>
              {signin === 'invalid' || signin === 'limited' ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(signin === 'limited' ? 'limited' : 'invalid')}
                </p>
              ) : null}
              <Button type="submit" className="w-full">
                {t('submit')}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('notConfigured')}
            </p>
          )}
          <Link className="text-sm text-primary hover:underline" href="/">
            {t('back')}
          </Link>
        </section>
      </main>
    )
  }

  const format = await getFormatter()
  const { enableReceiptExtract } = await getRuntimeFeatureFlags()
  const currentPage =
    typeof page === 'string' && /^[1-9]\d{0,3}$/.test(page) ? Number(page) : 1
  const groups = await prisma.group.findMany({
    where: availableGroupWhere(),
    select: { id: true, name: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (currentPage - 1) * pageSize,
    take: pageSize + 1,
  })

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/admin/groups/new">{t('create')}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin/groups/import">
              {t('SplitwiseImport.title')}
            </Link>
          </Button>
          <form method="post" action="/api/admin/session">
            <input type="hidden" name="intent" value="logout" />
            <Button type="submit" variant="outline">
              {t('signout')}
            </Button>
          </form>
        </div>
      </div>
      <section
        aria-labelledby="admin-groups"
        className="rounded-lg border bg-card text-card-foreground"
      >
        <h2 id="admin-groups" className="border-b px-4 py-3 font-semibold">
          {t('groups')}
        </h2>
        {groups.length ? (
          <ul className="divide-y">
            {groups.slice(0, pageSize).map((group) => {
              const path = `/groups/${group.id}/expenses`
              return (
                <li
                  key={group.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <Link
                      href={path}
                      className="block break-words font-medium hover:underline"
                    >
                      {group.name}
                    </Link>
                    <p className="text-sm text-muted-foreground">
                      {format.dateTime(group.createdAt, {
                        dateStyle: 'medium',
                      })}
                    </p>
                  </div>
                  <CopyButton
                    text={new URL(path, effectiveBaseUrl).href}
                    title={t('copyLink', { group: group.name })}
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {t('empty')}
          </p>
        )}
      </section>
      {currentPage > 1 || groups.length > pageSize ? (
        <nav className="flex flex-wrap gap-2" aria-label={t('pagination')}>
          {currentPage > 1 && (
            <Button asChild variant="outline">
              <Link href={`/admin?page=${currentPage - 1}`}>
                {t('previous')}
              </Link>
            </Button>
          )}
          {groups.length > pageSize && currentPage < 9999 && (
            <Button asChild variant="outline">
              <Link href={`/admin?page=${currentPage + 1}`}>{t('next')}</Link>
            </Button>
          )}
        </nav>
      ) : null}
      {enableReceiptExtract && <AdminReceiptQueue />}
    </main>
  )
}
