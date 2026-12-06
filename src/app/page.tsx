import { RecentGroupList } from '@/app/groups/recent-group-list'
import { TrackPage } from '@/lib/analytics/track-page'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Groups')
  return { title: t('recent') }
}

export default function HomePage() {
  return (
    <main className="app-shell flex flex-1 flex-col gap-7 py-7 sm:gap-9 sm:py-12">
      <TrackPage path="/" />
      <RecentGroupList />
    </main>
  )
}
