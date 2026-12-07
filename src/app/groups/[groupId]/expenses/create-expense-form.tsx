'use client'

import { Button } from '@/components/ui/button'
import { documentUploadPath } from '@/lib/expense-document-url'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { randomId } from '@/lib/random'
import { amountAsDecimal, getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ExpenseForm } from './expense-form'
import { ReceiptItemsSummary } from './receipt-items-summary'

export function CreateExpenseForm({
  groupId,
  receiptScanId,
  receiptDraftId,
  runtimeFeatureFlags,
}: {
  groupId: string
  receiptScanId?: string
  receiptDraftId?: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const t = useTranslations('CreateFromReceipt')
  const group = groupData?.group
  const receiptJob = trpc.groups.receipts.get.useQuery(
    { groupId, id: receiptScanId ?? '' },
    { enabled: !!receiptScanId && !!receiptDraftId },
  )
  const job = receiptJob.data
  const draft = job?.draft
  const receiptLink = `/groups/${groupId}/expenses?receipt=${receiptScanId ?? ''}`

  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const { mutateAsync: createExpenseMutateAsync } =
    trpc.groups.expenses.create.useMutation()

  // Minted here rather than on save: the id seeds which participant takes the
  // leftover minor unit of an uneven split (see `getExpenseShares`), so the
  // form needs it to preview the split the expense will actually be saved
  // with. Per mount, so a fresh visit to the page gets a fresh id.
  const [expenseId, setExpenseId] = useState(() => randomId())

  const utils = trpc.useUtils()
  const router = useRouter()

  if (!group || !categories) return null
  if (receiptDraftId && draft?.id !== receiptDraftId)
    return (
      <div className="space-y-2">
        <p role="status">
          {t(receiptJob.isFetching ? 'Queue.loading' : 'Saved.draftChanged')}
        </p>
        <Link href={receiptLink} className="underline">
          {t('Queue.reviewTitle')}
        </Link>
      </div>
    )

  return (
    <>
      {draft && draft.items.length > 0 && (
        <ReceiptItemsSummary
          group={group}
          items={draft.items}
          translationSource={
            runtimeFeatureFlags.enableReceiptExtract && job
              ? { groupId, source: { type: 'scan', id: job.id } }
              : undefined
          }
        >
          <Button asChild size="sm" variant="outline">
            <Link href={receiptLink}>{t('Saved.edit')}</Link>
          </Button>
        </ReceiptItemsSummary>
      )}
      <ExpenseForm
        key={draft?.id}
        group={group}
        categories={categories}
        expenseId={expenseId}
        receiptItems={draft?.items.length ? draft.items : undefined}
        receiptPrefill={
          job && draft
            ? {
                title: job.result?.title,
                date: job.result?.date,
                categoryId: job.result?.categoryId,
                amount: draft.amount
                  ? amountAsDecimal(draft.amount, getCurrencyFromGroup(group))
                  : 0,
                wholeReceiptParticipants: draft.wholeReceiptParticipants,
                document: {
                  url: `${documentUploadPath(groupId)}/${job.id}`,
                  width: job.width,
                  height: job.height,
                },
              }
            : undefined
        }
        onSubmit={async (expenseFormValues, participantId) => {
          try {
            await createExpenseMutateAsync({
              groupId,
              expenseFormValues,
              participantId,
              expenseId,
              receiptScanId,
              receiptDraftId,
            })
          } catch (error) {
            // The server may have created the expense and only the response
            // been lost; retrying with the same id would then collide with it
            // rather than create anything.
            setExpenseId(randomId())
            throw error
          }
          utils.groups.expenses.invalidate()
          if (receiptScanId)
            void utils.groups.receipts.list.invalidate({ groupId })
          utils.groups.stats.invalidate()
          router.push(`/groups/${group.id}`)
        }}
        runtimeFeatureFlags={runtimeFeatureFlags}
      />
    </>
  )
}
