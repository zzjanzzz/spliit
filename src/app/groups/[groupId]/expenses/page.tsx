import GroupExpensesPageClient from '@/app/groups/[groupId]/expenses/page.client'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { getTranslations } from 'next-intl/server'

// Render at request time rather than caching for an hour, so the flag below
// reflects the environment the server was started with.
export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  const t = await getTranslations('Expenses')

  return {
    title: t('title'),
  }
}

export default async function GroupExpensesPage() {
  const { enableReceiptExtract } = await getRuntimeFeatureFlags()
  return <GroupExpensesPageClient enableReceiptExtract={enableReceiptExtract} />
}
