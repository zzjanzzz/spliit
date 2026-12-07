import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Participant } from '@/generated/prisma/browser'
import { Reimbursement } from '@/lib/balances'
import { Currency } from '@/lib/currency'
import { formatCurrency } from '@/lib/utils'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { canActAsPayer, useCurrentGroup } from './current-group-context'

type Props = {
  reimbursements: Reimbursement[]
  ibans: Record<string, string | null>
  participants: Participant[]
  currency: Currency
  groupId: string
}

export function ReimbursementList({
  reimbursements,
  ibans,
  participants,
  currency,
  groupId,
}: Props) {
  const locale = useLocale()
  const { group } = useCurrentGroup()
  const accountText = useTranslations('Account')
  const t = useTranslations('Balances.Reimbursements')
  if (reimbursements.length === 0) {
    return <p className="text-sm pb-6">{t('noImbursements')}</p>
  }

  const getParticipant = (id: string) => participants.find((p) => p.id === id)
  return (
    <div className="text-sm">
      {reimbursements.map((reimbursement, index) => {
        const iban = ibans[reimbursement.to]
        return (
          <div
            className="flex justify-between gap-3 py-4"
            key={index}
            data-testid="reimbursement-row"
            data-from={getParticipant(reimbursement.from)?.name ?? ''}
            data-to={getParticipant(reimbursement.to)?.name ?? ''}
          >
            <div className="min-w-0 space-y-2">
              <div>
                {t.rich('owes', {
                  from: getParticipant(reimbursement.from)?.name ?? '',
                  to: getParticipant(reimbursement.to)?.name ?? '',
                  strong: (chunks) => <strong>{chunks}</strong>,
                })}
              </div>
              {iban && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs wrap-anywhere">
                    <span className="sr-only">IBAN </span>
                    {iban.match(/.{1,4}/g)?.join(' ')}
                  </span>
                  <CopyButton text={iban} title={accountText('copyIban')} />
                </div>
              )}
              {group && canActAsPayer(group, reimbursement.from) && (
                <Button variant="link" asChild className="-mx-4 -my-3">
                  <Link
                    href={`/groups/${groupId}/expenses/create?reimbursement=yes&from=${reimbursement.from}&to=${reimbursement.to}&amount=${reimbursement.amount}`}
                  >
                    {t('markAsPaid')}
                  </Link>
                </Button>
              )}
            </div>
            <div>{formatCurrency(currency, reimbursement.amount, locale)}</div>
          </div>
        )
      })}
    </div>
  )
}
