import { CreateGroup } from '@/app/groups/create/create-group'
import { hasAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'

export async function generateMetadata() {
  const t = await getTranslations('Admin')
  return { title: t('create'), robots: { index: false, follow: false } }
}

export default async function AdminCreateGroupPage() {
  if (!(await hasAdminSession())) redirect('/admin')
  const t = await getTranslations('Admin')
  const defaultCurrencyCode =
    env.DEFAULT_CURRENCY_CODE ?? env.NEXT_PUBLIC_DEFAULT_CURRENCY_CODE ?? 'USD'
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
      <Link href="/admin" className="text-sm text-primary hover:underline">
        {t('title')}
      </Link>
      <CreateGroup defaultCurrencyCode={defaultCurrencyCode} />
    </main>
  )
}
