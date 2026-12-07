'use client'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

const knownErrors = ['invalidUsername', 'usernameTaken', 'notPending'] as const

export function AccountInvitationForm() {
  const t = useTranslations('Admin.Accounts')
  const account = useTranslations('Account')
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [link, setLink] = useState('')
  const [error, setError] = useState<
    (typeof knownErrors)[number] | 'inviteError'
  >()

  return (
    <section className="app-panel space-y-3 p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{t('inviteTitle')}</h2>
      <form
        method="post"
        action="/api/admin/accounts"
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault()
          if (pending) return
          const submitter = (event.nativeEvent as SubmitEvent).submitter
          const data = new FormData(event.currentTarget, submitter)
          setPending(true)
          setLink('')
          setError(undefined)
          try {
            const response = await fetch('/api/admin/accounts', {
              method: 'POST',
              redirect: 'error',
              body: new URLSearchParams({
                intent: String(data.get('intent') ?? 'create'),
                username: String(data.get('username') ?? ''),
              }),
            })
            const result = (await response.json()) as {
              link?: unknown
              status?: unknown
            }
            if (response.ok && typeof result.link === 'string') {
              setLink(result.link)
              router.refresh()
            } else {
              setError(
                knownErrors.find((value) => value === result.status) ??
                  'inviteError',
              )
            }
          } catch {
            setError('inviteError')
          } finally {
            setPending(false)
          }
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="invite-username">{account('username')}</Label>
          <Input
            id="invite-username"
            name="username"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            required
          />
          <p className="text-sm text-muted-foreground">
            {account('usernameHint')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="create" disabled={pending}>
            {t('createInvite')}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="renew"
            variant="outline"
            disabled={pending}
          >
            {t('renewInvite')}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`status.${error}`)}
        </p>
      )}
      {link && (
        <div className="space-y-2 rounded-lg border p-3">
          <Label htmlFor="account-setup-link">{t('inviteLink')}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="account-setup-link"
              value={link}
              readOnly
              onFocus={(event) => event.target.select()}
            />
            <CopyButton text={link} title={t('copyInvite')} />
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {t('inviteHint')}
          </p>
        </div>
      )}
    </section>
  )
}
