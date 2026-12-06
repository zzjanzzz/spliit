import { hasAdminSession } from '@/lib/admin-session'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SplitwiseImportForm } from './splitwise-import-form'

export async function generateMetadata() {
  const t = await getTranslations('Admin.SplitwiseImport')
  return { title: t('title'), robots: { index: false, follow: false } }
}

export default async function AdminImportPage() {
  if (!(await hasAdminSession())) redirect('/admin')
  const t = await getTranslations('Admin')
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
      <Link href="/admin" className="text-sm text-primary hover:underline">
        {t('title')}
      </Link>
      <SplitwiseImportForm />
    </main>
  )
}
