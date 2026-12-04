import { CreateExpenseForm } from '@/app/groups/[groupId]/expenses/create-expense-form'
import { isDocumentFileId } from '@/lib/expense-document-url'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('ExpenseForm')

  return {
    title: t('Expense.create'),
  }
}

export default async function ExpensePage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string }>
  searchParams: Promise<{
    receiptScanId?: string | string[]
    receiptDraftId?: string | string[]
  }>
}) {
  const { groupId } = await params
  const { receiptScanId, receiptDraftId } = await searchParams
  return (
    <CreateExpenseForm
      groupId={groupId}
      receiptDraftId={
        typeof receiptDraftId === 'string' && isDocumentFileId(receiptDraftId)
          ? receiptDraftId
          : undefined
      }
      receiptScanId={
        typeof receiptScanId === 'string' && isDocumentFileId(receiptScanId)
          ? receiptScanId
          : undefined
      }
      runtimeFeatureFlags={await getRuntimeFeatureFlags()}
    />
  )
}
