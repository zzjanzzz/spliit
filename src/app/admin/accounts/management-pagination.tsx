import { Button } from '@/components/ui/button'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'

export async function ManagementPagination({
  label,
  previous,
  next,
}: {
  label: string
  previous?: string
  next?: string
}) {
  if (!previous && !next) return null
  const t = await getTranslations('Admin.Accounts')

  return (
    <nav
      className="flex flex-wrap gap-2 border-t px-4 py-3 sm:px-6"
      aria-label={label}
    >
      {previous && (
        <Button asChild variant="outline">
          <Link href={previous}>{t('previous')}</Link>
        </Button>
      )}
      {next && (
        <Button asChild variant="outline">
          <Link href={next}>{t('next')}</Link>
        </Button>
      )}
    </nav>
  )
}
