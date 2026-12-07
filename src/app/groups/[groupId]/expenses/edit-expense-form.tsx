'use client'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { parseDocumentUrl } from '@/lib/expense-document-url'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { canActAsPayer } from '../current-group-context'
import {
  EditSavedReceiptButton,
  ReceiptOcrPreview,
} from './create-from-receipt-button'
import { ExpenseComments } from './expense-comments'
import { ExpenseForm } from './expense-form'
import { ReceiptItemsSummary } from './receipt-items-summary'

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
  initialView,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
  initialView: 'expense' | 'comments'
}) {
  const t = useTranslations('ExpenseComments')
  const [view, setView] = useState<string>(initialView)
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const group = groupData?.group

  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const { data: expenseData } = trpc.groups.expenses.get.useQuery({
    groupId,
    expenseId,
  })
  const expense = expenseData?.expense
  const receipt = expenseData?.receipt

  const { mutateAsync: updateExpenseMutateAsync } =
    trpc.groups.expenses.update.useMutation()
  const { mutateAsync: deleteExpenseMutateAsync } =
    trpc.groups.expenses.delete.useMutation()

  const utils = trpc.useUtils()
  const router = useRouter()

  if (!group || !categories || !expense) return null

  const canEdit = canActAsPayer(group, expense.paidById)
  const receiptPhoto =
    expense.documents.find(({ ocrText }) => Boolean(ocrText)) ??
    expense.documents.find(
      ({ url }) => parseDocumentUrl(url)?.groupId === groupId,
    )

  return (
    <Tabs value={view} onValueChange={setView} className="space-y-4">
      <TabsList
        aria-label={t('views')}
        className="grid h-auto w-full grid-cols-2 sm:inline-grid sm:w-auto"
      >
        <TabsTrigger value="expense" className="min-h-10">
          {t('expense')}
        </TabsTrigger>
        <TabsTrigger value="comments" className="min-h-10">
          {t('title')}
        </TabsTrigger>
      </TabsList>
      <TabsContent
        value="expense"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        {receipt && (
          <ReceiptItemsSummary
            group={group}
            items={receipt.items}
            translationSource={
              runtimeFeatureFlags.enableReceiptExtract
                ? { groupId, source: { type: 'expense', id: expense.id } }
                : undefined
            }
          >
            {canEdit && (
              <EditSavedReceiptButton
                expense={{
                  id: expense.id,
                  title: expense.title,
                  amount: expense.amount,
                  receipt,
                  enableTranslation: runtimeFeatureFlags.enableReceiptExtract,
                  photo: receiptPhoto,
                }}
              />
            )}
          </ReceiptItemsSummary>
        )}
        {!receipt && receiptPhoto?.ocrText && (
          <ReceiptOcrPreview text={receiptPhoto.ocrText} />
        )}
        <ExpenseForm
          key={receipt?.version ?? expense.id}
          group={group}
          expense={expense}
          categories={categories}
          receiptItems={receipt?.items}
          onSubmit={async (expenseFormValues, participantId) => {
            await updateExpenseMutateAsync({
              expenseId,
              groupId,
              expenseFormValues,
              participantId,
            })
            utils.groups.expenses.invalidate()
            utils.groups.activities.invalidate()
            utils.groups.stats.invalidate()
            router.push(`/groups/${group.id}`)
          }}
          onDelete={async (participantId) => {
            await deleteExpenseMutateAsync({
              expenseId,
              groupId,
              participantId,
            })
            utils.groups.expenses.invalidate()
            utils.groups.activities.invalidate()
            utils.groups.stats.invalidate()
            router.push(`/groups/${group.id}`)
          }}
          runtimeFeatureFlags={runtimeFeatureFlags}
        />
      </TabsContent>
      <TabsContent
        value="comments"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        <ExpenseComments
          groupId={groupId}
          expenseId={expenseId}
          signedIn={!!group.viewerUsername}
          groupClosed={!!group.deleteAt}
          active={view === 'comments'}
        />
      </TabsContent>
    </Tabs>
  )
}
