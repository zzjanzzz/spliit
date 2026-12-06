'use client'

import { Button } from '@/components/ui/button'
import { localeLabels, type Locale } from '@/i18n/request'
import type { ReceiptTranslationItem } from '@/lib/receipt-translation'
import { trpc } from '@/trpc/client'
import type { AppRouter } from '@/trpc/routers/_app'
import { skipToken } from '@tanstack/react-query'
import type { inferRouterInputs } from '@trpc/server'
import { Languages, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

type TranslationInput =
  inferRouterInputs<AppRouter>['groups']['receipts']['translate']
export type ReceiptTranslationSource = Pick<
  TranslationInput,
  'groupId' | 'source'
>
type TranslatedItem = Pick<ReceiptTranslationItem, 'text' | 'uncertain'>

export function useReceiptTranslation(
  request: ReceiptTranslationSource | undefined,
  names: string[],
  automatic?: { language: Locale; items?: ReceiptTranslationItem[] },
) {
  const [selectedLanguage, setLanguage] = useState<Locale>()
  const utils = trpc.useUtils()
  const saved = trpc.groups.receipts.translation.useQuery(
    request ? { ...request, targetLocale: selectedLanguage } : skipToken,
    {
      refetchInterval: ({ state }) => {
        const status = state.data?.status
        return status === 'QUEUED' ||
          status === 'RUNNING' ||
          state.data?.cancelling
          ? 2000
          : false
      },
    },
  )
  const language =
    selectedLanguage ??
    saved.data?.targetLocale ??
    automatic?.language ??
    'de-DE'
  const mutation = trpc.groups.receipts.translate.useMutation({
    onSuccess: async (data, { groupId, source, targetLocale }) => {
      await utils.groups.receipts.translation.cancel({ groupId, source })
      utils.groups.receipts.translation.setData(
        { groupId, source, targetLocale },
        data,
      )
      utils.groups.receipts.translation.setData({ groupId, source }, data)
      if (source.type === 'scan')
        void utils.groups.receipts.list.invalidate({ groupId })
    },
  })
  const submitted = mutation.variables
  const cancel = trpc.groups.receipts.cancelTranslation.useMutation({
    onSettled: async (_data, _error, { groupId, source }) => {
      await utils.groups.receipts.translation.invalidate({ groupId, source })
      if (source.type === 'scan')
        void utils.groups.receipts.list.invalidate({ groupId })
    },
  })
  const matches =
    submitted &&
    request &&
    submitted.targetLocale === language &&
    submitted.groupId === request.groupId &&
    submitted.source.type === request.source.type &&
    submitted.source.id === request.source.id
  const automaticItems =
    automatic?.language === language ? automatic.items : undefined
  const translated = new Map<string, TranslatedItem>(
    automaticItems?.map((item) => [item.name, item]),
  )
  const translation = saved.data?.targetLocale === language ? saved.data : null
  translation?.result?.forEach((item) => translated.set(item.name, item))
  const status = translation?.status
  const canCancel = status === 'QUEUED' || status === 'RUNNING'
  const cancelling = cancel.isPending || !!translation?.cancelling
  const pending = mutation.isPending || canCancel || cancelling
  const itemNames = [
    ...new Set(names.map((name) => name.trim()).filter(Boolean)),
  ]

  return {
    enabled: !!request && itemNames.length > 0,
    language,
    setLanguage,
    pending,
    canCancel: canCancel && !cancelling,
    cancelling,
    cancelled: status === 'CANCELLED' && !cancelling,
    cancelError: cancel.error,
    running: status === 'RUNNING',
    complete: status === 'READY' || (!translation && !!automaticItems),
    failed:
      status === 'FAILED' ||
      (!translation &&
        !matches &&
        automatic?.language === language &&
        !automaticItems),
    hasTranslations: itemNames.some((name) => {
      const text = translated.get(name)?.text
      return !!text && text !== name
    }),
    error: (matches ? mutation.error : null) ?? saved.error,
    translate() {
      if (request && itemNames.length && !pending) {
        cancel.reset()
        mutation.mutate({
          ...request,
          targetLocale: language,
          names: itemNames,
        })
      }
    },
    cancel() {
      if (request && translation && canCancel && !cancelling)
        cancel.mutate({
          ...request,
          targetLocale: language,
          queuedAt: translation.queuedAt,
        })
    },
    get(name: string) {
      return translated.get(name.trim())
    },
  }
}

export function ReceiptTranslationLanguageSelect({
  language,
  onChange,
  disabled,
}: {
  language: Locale
  onChange: (locale: Locale) => void
  disabled?: boolean
}) {
  const t = useTranslations('CreateFromReceipt.Translation')
  return (
    <label className="flex w-fit flex-col gap-1 text-sm">
      {t('language')}
      <select
        className="h-9 min-w-32 rounded-md border border-input bg-background px-2 focus-visible:outline-ring"
        value={language}
        onChange={(event) => onChange(event.target.value as Locale)}
        disabled={disabled}
      >
        {Object.entries(localeLabels).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function ReceiptTranslationControls({
  translation,
}: {
  translation: ReturnType<typeof useReceiptTranslation>
}) {
  const t = useTranslations('CreateFromReceipt.Translation')
  if (!translation.enabled) return null
  const pendingLabel = translation.cancelling
    ? 'cancelling'
    : translation.running
      ? 'loading'
      : 'queued'

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <ReceiptTranslationLanguageSelect
          language={translation.language}
          onChange={translation.setLanguage}
          disabled={translation.pending}
        />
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
          {t(translation.pending ? pendingLabel : 'translate')}
        </Button>
        {translation.canCancel && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={translation.cancel}
          >
            {t('cancel')}
          </Button>
        )}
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
              ? pendingLabel
              : translation.hasTranslations
                ? 'complete'
                : 'noChanges',
          )}
        </span>
      ) : null}
      {translation.cancelled && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('cancelled')}
        </p>
      )}
      {translation.cancelError && (
        <p role="alert" className="text-sm text-destructive">
          {t('cancelError')}
        </p>
      )}
      {(translation.error || translation.failed) && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            translation.error?.data?.code === 'TOO_MANY_REQUESTS'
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
