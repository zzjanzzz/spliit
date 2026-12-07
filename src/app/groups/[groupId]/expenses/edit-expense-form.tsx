'use client'

import { parseDocumentUrl } from '@/lib/expense-document-url'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useRouter } from 'next/navigation'
import { canActAsPayer } from '../current-group-context'
import {
  EditSavedReceiptButton,
  ReceiptOcrPreview,
} from './create-from-receipt-button'
import { ExpenseForm } from './expense-form'
import { ReceiptItemsSummary } from './receipt-items-summary'

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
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
    <>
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
    </>
  )
}
