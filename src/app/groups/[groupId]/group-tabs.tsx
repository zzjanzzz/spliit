'use client'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Activity,
  BarChart3,
  Info,
  Receipt,
  Scale,
  Settings,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { ComponentType } from 'react'

type Props = {
  groupId: string
}

export function GroupTabs({ groupId }: Props) {
  const t = useTranslations()
  const pathname = usePathname()
  const value = pathname.split('/')[3] || 'expenses'
  const router = useRouter()

  const tabs: { value: string; label: string; Icon: ComponentType<any> }[] = [
    { value: 'expenses', label: t('Expenses.title'), Icon: Receipt },
    { value: 'balances', label: t('Balances.title'), Icon: Scale },
    { value: 'information', label: t('Information.title'), Icon: Info },
    { value: 'stats', label: t('Stats.title'), Icon: BarChart3 },
    { value: 'activity', label: t('Activity.title'), Icon: Activity },
    { value: 'edit', label: t('Settings.title'), Icon: Settings },
  ]

  return (
    <Tabs
      value={value}
      className="w-full min-w-0"
      onValueChange={(value) => {
        router.push(`/groups/${groupId}/${value}`)
      }}
    >
      <TabsList className="grid h-auto w-full grid-cols-3 gap-1 rounded-xl border bg-background/80 p-1 sm:grid-cols-6">
        {tabs.map(({ value, label, Icon }) => (
          <TabsTrigger
            key={value}
            value={value}
            title={label}
            aria-label={label}
            className="h-full min-h-12 min-w-0 flex-col justify-center gap-0.5 rounded-lg px-1 text-center text-[0.6875rem] leading-tight whitespace-normal hover:bg-accent/70 data-[state=active]:bg-primary data-[state=active]:font-semibold data-[state=active]:text-primary-foreground sm:text-xs lg:min-h-10 lg:flex-row lg:gap-2 lg:px-1.5 lg:text-sm dark:data-[state=active]:bg-primary/15 dark:data-[state=active]:text-primary"
          >
            <Icon className="size-3.5 shrink-0 lg:size-4" aria-hidden />
            {value === 'information' ? (
              <>
                <span className="sm:hidden">{t('Information.shortTitle')}</span>
                <span className="hidden min-w-0 max-w-full sm:inline">
                  {label}
                </span>
              </>
            ) : (
              <span className="min-w-0 max-w-full hyphens-auto wrap-anywhere">
                {label}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
