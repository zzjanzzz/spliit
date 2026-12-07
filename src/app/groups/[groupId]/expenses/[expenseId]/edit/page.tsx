import { EditExpenseForm } from '@/app/groups/[groupId]/expenses/edit-expense-form'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('ExpenseForm')

  return {
    title: t('Expense.edit'),
  }
}

export default async function EditExpensePage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string; expenseId: string }>
  searchParams: Promise<{ view?: string }>
}) {
  const [{ groupId, expenseId }, { view }] = await Promise.all([
    params,
    searchParams,
  ])
  return (
    <EditExpenseForm
      key={expenseId}
      initialView={view === 'comments' ? 'comments' : 'expense'}
      groupId={groupId}
      expenseId={expenseId}
      runtimeFeatureFlags={await getRuntimeFeatureFlags()}
    />
  )
}
