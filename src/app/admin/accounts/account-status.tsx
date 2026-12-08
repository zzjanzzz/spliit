import { cn } from '@/lib/utils'
import { getTranslations } from 'next-intl/server'

export async function AccountStatus({
  expiresAt,
  now,
}: {
  expiresAt: Date | null
  now: Date
}) {
  const t = await getTranslations('Admin.Accounts.state')
  const status = expiresAt
    ? expiresAt > now
      ? 'pending'
      : 'expired'
    : 'active'

  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium',
        status === 'active'
          ? 'bg-primary/10 text-primary'
          : 'bg-muted text-foreground',
      )}
    >
      {t(status)}
    </span>
  )
}
