'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useId, useState } from 'react'
import { useCurrentGroup } from './current-group-context'

export function GroupAccountControl() {
  const { group, groupId } = useCurrentGroup()
  const t = useTranslations('Account')
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState<
    'joinConflict' | 'joinFull' | 'joinError' | null
  >(null)
  const id = useId()
  const utils = trpc.useUtils()
  const join = trpc.groups.join.useMutation()

  if (!group || group.deleteAt || group.viewerParticipantId) return null
  if (!group.viewerUsername) {
    return (
      <Link
        className="self-start px-1 py-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        href={`/account?group=${encodeURIComponent(groupId)}`}
      >
        {t('loginToJoin')}
      </Link>
    )
  }
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {t('join')}
      </Button>
      <form
        id={id}
        hidden={!expanded}
        className="mt-3 space-y-3"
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
              setExpanded(false)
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
          <Label htmlFor={`${id}-name`}>{t('displayName')}</Label>
          <Input
            id={`${id}-name`}
            name="name"
            defaultValue={group.viewerUsername}
            maxLength={50}
            minLength={2}
            required
          />
        </div>
        <p className="text-sm text-muted-foreground">{t('joinHint')}</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
        <Button type="submit" disabled={join.isPending}>
          {t('confirmJoin')}
        </Button>
      </form>
    </div>
  )
}
