import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { hasAdminSession } from '@/lib/admin-session'
import { effectiveBaseUrl, env } from '@/lib/env'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import {
  FileUp,
  LogOut,
  Plus,
  ShieldCheck,
  UserRoundPlus,
  Users,
} from 'lucide-react'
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
      <main className="mx-auto w-full max-w-md px-4 py-12 sm:px-6 sm:py-16">
        <section className="app-panel space-y-5 p-5 sm:p-7">
          <div
            className="grid size-12 place-items-center rounded-2xl icon-tile"
            aria-hidden
          >
            <ShieldCheck className="size-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{t('signin')}</h1>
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
    <main className="app-shell space-y-7 py-7 sm:space-y-9 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <h1 className="page-heading">{t('title')}</h1>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/admin/groups/new" className="gap-2">
              <Plus className="size-4" aria-hidden />
              {t('create')}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin/groups/import" className="gap-2">
              <FileUp className="size-4 text-muted-foreground" aria-hidden />
              {t('SplitwiseImport.title')}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin/accounts" className="gap-2">
              <Users className="size-4" aria-hidden />
              {t('Accounts.title')}
            </Link>
          </Button>
          <form method="post" action="/api/admin/session">
            <input type="hidden" name="intent" value="logout" />
            <Button type="submit" variant="ghost" className="gap-2">
              <LogOut className="size-4 text-muted-foreground" aria-hidden />
              {t('signout')}
            </Button>
          </form>
        </div>
      </div>
      <section
        aria-labelledby="admin-groups"
        className="app-panel overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-lg font-semibold tracking-tight sm:px-6 sm:py-4">
          <h2 id="admin-groups">{t('groups')}</h2>
          <Link
            href="/admin/accounts?view=groups"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('Accounts.browseGroups')}
          </Link>
        </div>
        {groups.length ? (
          <ul className="divide-y">
            {groups.slice(0, pageSize).map((group) => {
              const path = `/groups/${group.id}/expenses`
              return (
                <li
                  key={group.id}
                  className="flex items-center gap-3 px-4 py-3 sm:px-6"
                >
                  <div
                    className="grid size-9 shrink-0 place-items-center rounded-lg icon-tile"
                    aria-hidden
                  >
                    <Users className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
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
                  <Button asChild size="icon" variant="outline">
                    <Link
                      href={`/admin/accounts?group=${group.id}`}
                      aria-label={t('Accounts.manageGroup', {
                        name: group.name,
                      })}
                      title={t('Accounts.manageGroup', { name: group.name })}
                    >
                      <UserRoundPlus className="size-4" aria-hidden />
                    </Link>
                  </Button>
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
