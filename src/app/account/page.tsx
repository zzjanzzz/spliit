import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { accountExpenseReturn } from '@/lib/account-form'
import { getAccountGroups } from '@/lib/account-groups'
import { MIN_ACCOUNT_PASSWORD_LENGTH } from '@/lib/account-password'
import { getAccount } from '@/lib/account-session'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { prisma } from '@/lib/prisma'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { JoinGroupForm } from './join-group-form'

export async function generateMetadata() {
  const t = await getTranslations('Account')
  return { title: t('title'), robots: { index: false, follow: false } }
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string
    status?: string
    group?: string
    expense?: string
    join?: string
  }>
}) {
  const [viewer, t, params] = await Promise.all([
    getAccount(),
    getTranslations('Account'),
    searchParams,
  ])
  const groupId =
    typeof params.group === 'string' && isDocumentGroupId(params.group)
      ? params.group
      : null
  const expenseReturn =
    params.join === '1' ? null : accountExpenseReturn(groupId, params.expense)
  const groupPath =
    expenseReturn?.path ?? (groupId ? `/groups/${groupId}/expenses` : '/')
  const register = params.mode === 'register'
  const group = groupId
    ? await prisma.group.findUnique({
        where: { id: groupId, deleteAt: null },
        select: { id: true, name: true },
      })
    : null
  const join = !!group && params.join === '1'
  const statuses = [
    'invalid',
    'limited',
    'invalidUsername',
    'invalidPassword',
    'usernameTaken',
    'signinRequired',
    'invalidIban',
    'saved',
    'passwordChanged',
  ] as const
  const status = statuses.find((value) => value === params.status)
  const success = status === 'saved' || status === 'passwordChanged'
  const notice = status && (
    <p
      role={success ? 'status' : 'alert'}
      className={success ? 'text-sm' : 'text-sm text-destructive'}
    >
      {t(`status.${status}`, { min: MIN_ACCOUNT_PASSWORD_LENGTH })}
    </p>
  )

  if (!viewer) {
    const switchMode = new URLSearchParams()
    if (!register) switchMode.set('mode', 'register')
    if (groupId) switchMode.set('group', groupId)
    if (expenseReturn) switchMode.set('expense', expenseReturn.id)
    if (join) switchMode.set('join', '1')
    return (
      <main className="app-panel mx-auto my-6 w-[calc(100%-2rem)] max-w-md space-y-4 p-5 sm:my-10 sm:p-7">
        <h1 className="text-2xl font-semibold">
          {t(register ? 'register' : 'login')}
        </h1>
        {group && (
          <p className="text-sm text-muted-foreground wrap-anywhere">
            {t('forGroup', { name: group.name })}
          </p>
        )}
        {notice}
        <form action="/api/account" method="post" className="space-y-4">
          <input
            type="hidden"
            name="intent"
            value={register ? 'register' : 'login'}
          />
          {groupId && <input type="hidden" name="group" value={groupId} />}
          {expenseReturn && (
            <input type="hidden" name="expense" value={expenseReturn.id} />
          )}
          {join && <input type="hidden" name="join" value="1" />}
          <div className="space-y-2">
            <Label htmlFor="account-username">{t('username')}</Label>
            <Input
              id="account-username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={32}
              required
            />
            {register && (
              <p className="text-sm text-muted-foreground">
                {t('usernameHint')}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-password">{t('password')}</Label>
            <Input
              id="account-password"
              name="password"
              type="password"
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={register ? MIN_ACCOUNT_PASSWORD_LENGTH : undefined}
              maxLength={256}
              required
            />
            {register && (
              <p className="text-sm text-muted-foreground">
                {t('passwordHint', { min: MIN_ACCOUNT_PASSWORD_LENGTH })}
              </p>
            )}
          </div>
          <Button type="submit" className="min-h-11 w-full">
            {t(register ? 'register' : 'login')}
          </Button>
        </form>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <Link
            className="underline underline-offset-4"
            href={switchMode.size ? `/account?${switchMode}` : '/account'}
          >
            {t(register ? 'login' : 'register')}
          </Link>
          <Link className="underline underline-offset-4" href={groupPath}>
            {t('continueAsGuest')}
          </Link>
        </div>
      </main>
    )
  }

  if (group && join) {
    const membership = await prisma.accountMembership.findUnique({
      where: { groupId_accountId: { groupId: group.id, accountId: viewer.id } },
      select: { participantId: true },
    })
    if (membership) redirect(groupPath)
    return (
      <main className="app-panel mx-auto my-6 w-[calc(100%-2rem)] max-w-md space-y-4 p-5 sm:my-10 sm:p-7">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold wrap-anywhere">
            {t('joinGroup', { name: group.name })}
          </h1>
          <p className="text-sm text-muted-foreground wrap-anywhere">
            {t('signedInAs', { username: viewer.username })}
          </p>
        </div>
        <section className="space-y-2 rounded-lg border p-3 text-sm">
          <h2 className="font-semibold">{t('alreadyListed')}</h2>
          <p className="text-muted-foreground">{t('joinHint')}</p>
        </section>
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">
            {t('newToGroup')}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-muted-foreground">{t('newEntryHint')}</p>
            <JoinGroupForm groupId={group.id} username={viewer.username} />
          </div>
        </details>
        <Link
          className="inline-block py-1 text-sm underline underline-offset-4"
          href={groupPath}
        >
          {t('backToGroup')}
        </Link>
      </main>
    )
  }

  const [account, accountGroups] = await Promise.all([
    prisma.account.findUniqueOrThrow({
      where: { id: viewer.id },
      select: { iban: true },
    }),
    getAccountGroups(viewer.id),
  ])
  return (
    <main className="app-shell max-w-3xl space-y-4 py-6 sm:py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-heading">{t('title')}</h1>
          <p className="text-muted-foreground">{viewer.username}</p>
        </div>
        <form action="/api/account" method="post">
          <input type="hidden" name="intent" value="logout" />
          <Button type="submit" variant="outline">
            {t('logout')}
          </Button>
        </form>
      </header>
      {notice}
      {groupId && (
        <Link
          className="inline-block underline underline-offset-4"
          href={groupPath}
        >
          {t('backToGroup')}
        </Link>
      )}
      <section className="app-panel space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-semibold">{t('groups')}</h2>
        {accountGroups.length ? (
          <ul className="divide-y">
            {accountGroups.map(({ id, name, participantName }) => (
              <li key={id}>
                <Link
                  className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-2 hover:underline"
                  href={`/groups/${id}/expenses`}
                >
                  <span className="font-medium wrap-anywhere">{name}</span>
                  <span className="text-sm text-muted-foreground wrap-anywhere">
                    {participantName}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('noGroups')}</p>
        )}
      </section>
      <section className="app-panel p-4 sm:p-6">
        <form action="/api/account" method="post" className="space-y-3">
          <input type="hidden" name="intent" value="iban" />
          <Label className="text-lg" htmlFor="account-iban">
            {t('iban')}
          </Label>
          <Input
            id="account-iban"
            name="iban"
            defaultValue={account.iban ?? ''}
            maxLength={50}
            autoCapitalize="characters"
            spellCheck={false}
          />
          <p className="text-sm text-muted-foreground">{t('ibanHint')}</p>
          <Button type="submit">{t('saveIban')}</Button>
        </form>
      </section>
      <section className="app-panel p-4 sm:p-6">
        <h2 className="mb-3 text-lg font-semibold">{t('changePassword')}</h2>
        <form action="/api/account" method="post" className="space-y-3">
          <input type="hidden" name="intent" value="password" />
          <div className="space-y-2">
            <Label htmlFor="current-password">{t('currentPassword')}</Label>
            <Input
              id="current-password"
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={256}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-password">{t('newPassword')}</Label>
            <Input
              id="new-password"
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={MIN_ACCOUNT_PASSWORD_LENGTH}
              maxLength={256}
              required
            />
            <p className="text-sm text-muted-foreground">
              {t('passwordHint', { min: MIN_ACCOUNT_PASSWORD_LENGTH })}
            </p>
          </div>
          <Button type="submit" variant="outline">
            {t('changePassword')}
          </Button>
        </form>
      </section>
    </main>
  )
}
