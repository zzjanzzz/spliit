import { Participant } from '@/generated/prisma/browser'
import { Balances } from '@/lib/balances'
import { Currency } from '@/lib/currency'
import { cn, formatCurrency } from '@/lib/utils'
import { useLocale } from 'next-intl'

type Props = {
  balances: Balances
  participants: Participant[]
  currency: Currency
}

export function BalancesList({ balances, participants, currency }: Props) {
  const locale = useLocale()
  const maxBalance = Math.max(
    1,
    ...Object.values(balances).map((balance) => Math.abs(balance.total)),
  )

  return (
    <ul className="divide-y border-y text-sm">
      {participants.map((participant) => {
        const balance = balances[participant.id]?.total ?? 0
        return (
          <li
            key={participant.id}
            data-testid="balance-row"
            data-participant={participant.name}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-2 py-3"
          >
            <span className="font-medium wrap-anywhere">
              {participant.name}
            </span>
            <span
              className={cn(
                'text-end font-semibold tabular-nums',
                balance > 0 && 'amount-positive',
                balance < 0 && 'amount-negative',
                balance === 0 && 'text-muted-foreground',
              )}
            >
              {formatCurrency(currency, balance, locale)}
            </span>
            <div
              className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted"
              aria-hidden
            >
              {balance !== 0 && (
                <div
                  className={cn(
                    'h-full rounded-full bg-current',
                    balance > 0 ? 'amount-positive' : 'amount-negative',
                  )}
                  style={{
                    width: (Math.abs(balance) / maxBalance) * 100 + '%',
                  }}
                />
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
