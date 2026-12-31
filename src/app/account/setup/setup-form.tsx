'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useState, useSyncExternalStore } from 'react'

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

export function AccountSetupForm({
  minPasswordLength,
}: {
  minPasswordLength: number
}) {
  const t = useTranslations('Account')
  const token = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => null,
  )
  const [pending, setPending] = useState(false)
  const [username, setUsername] = useState('')
  const [error, setError] = useState<
    'invalidLink' | 'invalidPassword' | 'mismatch' | 'failed'
  >()
  const invalidLink = token === '' || error === 'invalidLink'

  return (
    <main className="app-panel mx-auto my-6 w-[calc(100%-2rem)] max-w-md space-y-4 p-5 sm:my-10 sm:p-7">
      <h1 className="text-2xl font-semibold">{t('Setup.title')}</h1>
      {username ? (
        <p role="status">{t('Setup.ready', { username })}</p>
      ) : invalidLink ? (
        <p role="alert" className="text-sm text-destructive">
          {t('Setup.invalidLink')}
        </p>
      ) : (
        token && (
          <form
            method="post"
            action="/api/account/setup"
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault()
              if (pending) return
              const data = new FormData(event.currentTarget)
              const password = String(data.get('password') ?? '')
              if (password !== data.get('confirmPassword')) {
                setError('mismatch')
                return
              }
              setError(undefined)
              setPending(true)
              try {
                const response = await fetch('/api/account/setup', {
                  method: 'POST',
                  redirect: 'error',
                  body: new URLSearchParams({ token, password }),
                })
                const result = (await response.json()) as { username?: unknown }
                if (response.ok && typeof result.username === 'string') {
                  window.history.replaceState(
                    window.history.state,
                    '',
                    window.location.pathname,
                  )
                  setUsername(result.username)
                } else {
                  setError(
                    response.status === 410
                      ? 'invalidLink'
                      : response.status === 400
                        ? 'invalidPassword'
                        : 'failed',
                  )
                }
              } catch {
                setError('failed')
              } finally {
                setPending(false)
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="setup-password">{t('newPassword')}</Label>
              <Input
                id="setup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={minPasswordLength}
                maxLength={256}
                required
              />
              <p className="text-sm text-muted-foreground">
                {t('passwordHint', { min: minPasswordLength })}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-confirm-password">
                {t('Setup.confirm')}
              </Label>
              <Input
                id="setup-confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                maxLength={256}
                required
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error === 'invalidPassword'
                  ? t('status.invalidPassword', { min: minPasswordLength })
                  : t(`Setup.${error}`)}
              </p>
            )}
            <Button
              type="submit"
              className="min-h-11 w-full"
              disabled={pending}
            >
              {t('Setup.save')}
            </Button>
          </form>
        )
      )}
      <Link
        href="/account"
        className="inline-block text-sm underline underline-offset-4"
      >
        {t('login')}
      </Link>
    </main>
  )
}
