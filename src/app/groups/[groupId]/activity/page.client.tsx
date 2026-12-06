import { ActivityList } from '@/app/groups/[groupId]/activity/activity-list'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useTranslations } from 'next-intl'

export function ActivityPageClient() {
  const t = useTranslations('Activity')

  return (
    <>
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent className="p-0 sm:p-0">
          <ActivityList />
        </CardContent>
      </Card>
    </>
  )
}
