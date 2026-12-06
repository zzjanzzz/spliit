'use client'

import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useTransition } from 'react'

export function ReceiptQueueRefresh({ active }: { active: boolean }) {
  const t = useTranslations('Admin.ReceiptQueue')
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (pending) return
    const timer = setInterval(
      () => {
        if (document.visibilityState === 'visible')
          startTransition(() => router.refresh())
      },
      active ? 5000 : 15000,
    )
    return () => clearInterval(timer)
  }, [active, pending, router])

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {t('refresh')}
    </Button>
  )
}
