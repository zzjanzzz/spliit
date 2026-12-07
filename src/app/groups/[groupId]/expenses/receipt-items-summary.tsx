'use client'

import type { SavedReceiptItems } from '@/lib/receipt-items'
import { formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { useLocale, useTranslations } from 'next-intl'
import type { PropsWithChildren } from 'react'
import {
  ReceiptItemTranslation,
  ReceiptTranslationControls,
  useReceiptTranslation,
  type ReceiptTranslationSource,
} from './receipt-translation'

export function ReceiptItemsSummary({
  group,
  items,
  translationSource,
  children,
}: PropsWithChildren<{
  group: Parameters<typeof getCurrencyFromGroup>[0] & {
    participants: { id: string; name: string }[]
  }
  items: SavedReceiptItems
  translationSource?: ReceiptTranslationSource
}>) {
  const t = useTranslations('CreateFromReceipt')
  const locale = useLocale()
  const currency = getCurrencyFromGroup(group)
  const names = new Map(group.participants.map(({ id, name }) => [id, name]))
  const translation = useReceiptTranslation(
    translationSource,
    items.map(({ name }) => name),
  )
  return (
    <section className="mb-4 space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('Saved.title')}</h2>
        {children}
      </div>
      <ReceiptTranslationControls translation={translation} />
      <ul className="divide-y">
        {items.map(
          ({ name, amount, participants, weights, fixedShares }, index) => (
            <li
              key={index}
              className="flex items-start justify-between gap-3 py-2 text-sm"
            >
              <div className="min-w-0 wrap-anywhere">
                <p>{name}</p>
                <ReceiptItemTranslation
                  original={name}
                  item={translation.get(name)}
                  language={translation.language}
                />
                <p className="text-muted-foreground">
                  {participants
                    .map((id) => {
                      const name = names.get(id) ?? t('unknown')
                      if (fixedShares)
                        return t('Items.participantAmount', {
                          name,
                          amount: formatCurrency(
                            currency,
                            fixedShares[id],
                            locale,
                          ),
                        })
                      return weights && Object.keys(weights).length > 0
                        ? t('Items.participantWeight', {
                            name,
                            weight: weights[id] ?? 1,
                          })
                        : name
                    })
                    .join(', ')}
                </p>
              </div>
              <span className="shrink-0 tabular-nums">
                {formatCurrency(currency, amount, locale)}
              </span>
            </li>
          ),
        )}
      </ul>
    </section>
  )
}
