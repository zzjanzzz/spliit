'use client'

import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useCurrentGroup } from './current-group-context'

export function GroupAccountControl() {
  const { group, groupId } = useCurrentGroup()
  const t = useTranslations('Account')
  if (!group || group.deleteAt || group.viewerParticipantId) return null

  return (
    <Button
      asChild
      size="sm"
      variant="outline"
      className="min-h-11 self-start sm:min-h-9"
    >
      <Link href={`/account?group=${encodeURIComponent(groupId)}&join=1`}>
        {t('join')}
      </Link>
    </Button>
  )
}
