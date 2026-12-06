'use client'

import { Button } from '@/components/ui/button'
import { localeLabels, type Locale } from '@/i18n/request'
import { trpc } from '@/trpc/client'
import type { AppRouter } from '@/trpc/routers/_app'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import { Languages, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

type TranslationInput =
  inferRouterInputs<AppRouter>['groups']['receipts']['translate']
export type ReceiptTranslationSource = Pick<
  TranslationInput,
  'groupId' | 'source'
>
type TranslatedItem =
  inferRouterOutputs<AppRouter>['groups']['receipts']['translate'][number]

export function useReceiptTranslation(
  request: ReceiptTranslationSource | undefined,
  names: string[],
) {
  const [language, setLanguage] = useState<Locale>('de-DE')
  const mutation = trpc.groups.receipts.translate.useMutation()
  const submitted = mutation.variables
  const matches =
    submitted &&
    request &&
    submitted.targetLocale === language &&
    submitted.groupId === request.groupId &&
    submitted.source.type === request.source.type &&
    submitted.source.id === request.source.id
  const translated = new Map<string, TranslatedItem>()
  const results = mutation.data
  if (matches && results) {
    submitted.names.forEach((name, index) => {
      const item = results[index]
      if (item) translated.set(name, item)
    })
  }
  const itemNames = [
    ...new Set(names.map((name) => name.trim()).filter(Boolean)),
  ]

  return {
    enabled: !!request && itemNames.length > 0,
    language,
    setLanguage,
    pending: mutation.isPending,
    complete: !!matches && mutation.isSuccess,
    hasTranslations: itemNames.some((name) => {
      const text = translated.get(name)?.text
      return !!text && text !== name
    }),
    error: matches ? mutation.error : null,
    translate() {
      if (request && itemNames.length && !mutation.isPending)
        mutation.mutate({
          ...request,
          targetLocale: language,
          names: itemNames,
        })
    },
    get(name: string) {
      return translated.get(name.trim())
    },
  }
}

export function ReceiptTranslationControls({
  translation,
}: {
  translation: ReturnType<typeof useReceiptTranslation>
}) {
  const t = useTranslations('CreateFromReceipt.Translation')
  if (!translation.enabled) return null

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          {t('language')}
          <select
            className="h-9 min-w-32 rounded-md border border-input bg-background px-2 focus-visible:outline-ring"
            value={translation.language}
            onChange={(event) =>
              translation.setLanguage(event.target.value as Locale)
            }
            disabled={translation.pending}
          >
            {Object.entries(localeLabels).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={translation.pending}
          onClick={translation.translate}
        >
          {translation.pending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Languages className="size-4" />
          )}
          {t(translation.pending ? 'loading' : 'translate')}
        </Button>
      </div>
      {translation.pending || translation.complete ? (
        <span
          className={
            translation.complete && !translation.hasTranslations
              ? 'block text-sm text-muted-foreground'
              : 'sr-only'
          }
          role="status"
        >
          {t(
            translation.pending
              ? 'loading'
              : translation.hasTranslations
                ? 'complete'
                : 'noChanges',
          )}
        </span>
      ) : null}
      {translation.error && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            translation.error.data?.code === 'TOO_MANY_REQUESTS'
              ? 'busy'
              : 'error',
          )}
        </p>
      )}
    </div>
  )
}

export function ReceiptItemTranslation({
  original,
  item,
  language,
}: {
  original: string
  item: TranslatedItem | undefined
  language: Locale
}) {
  const t = useTranslations('CreateFromReceipt.Translation')
  if (!item) return null
  const text = item.text === original.trim() ? null : item.text
  if (!text && !item.uncertain) return null
  return (
    <p className="wrap-anywhere text-sm text-muted-foreground">
      {text && <span lang={language}>{text}</span>}
      {item.uncertain && (
        <span className={text ? 'ms-2 italic' : 'italic'}>
          {t('uncertain')}
        </span>
      )}
    </p>
  )
}
