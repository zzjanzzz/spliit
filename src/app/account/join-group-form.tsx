'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function JoinGroupForm({
  groupId,
  username,
}: {
  groupId: string
  username: string
}) {
  const t = useTranslations('Account')
  const router = useRouter()
  const utils = trpc.useUtils()
  const join = trpc.groups.join.useMutation()
  const [error, setError] = useState<
    'joinConflict' | 'joinFull' | 'joinError' | null
  >(null)

  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault()
        const name = new FormData(event.currentTarget).get('name')
        if (typeof name !== 'string') return

        setError(null)
        try {
          const result = await join.mutateAsync({ groupId, name })
          if (result === 'linked') {
            await Promise.all([
              utils.groups.get.invalidate({ groupId }),
              utils.groups.getDetails.invalidate({ groupId }),
            ])
            router.replace(`/groups/${groupId}/expenses`)
            return
          }
          setError(
            result === 'conflict'
              ? 'joinConflict'
              : result === 'full'
                ? 'joinFull'
                : 'joinError',
          )
        } catch {
          setError('joinError')
        }
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="participant-name">{t('displayName')}</Label>
        <Input
          id="participant-name"
          name="name"
          defaultValue={username}
          maxLength={50}
          minLength={2}
          autoComplete="nickname"
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
      <Button
        type="submit"
        className="min-h-11 w-full"
        disabled={join.isPending}
      >
        {t('confirmJoin')}
      </Button>
    </form>
  )
}
