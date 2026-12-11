'use server'

import { env } from './env'

export async function getRuntimeFeatureFlags() {
  return {
    enableExpenseDocuments:
      env.ENABLE_EXPENSE_DOCUMENTS || env.ENABLE_RECEIPT_EXTRACT,
    enableReceiptExtract: env.ENABLE_RECEIPT_EXTRACT,
    enableCategoryExtract: env.ENABLE_CATEGORY_EXTRACT,
    enableGroupDeletion: env.ENABLE_GROUP_DELETION,
  }
}

export type RuntimeFeatureFlags = Awaited<
  ReturnType<typeof getRuntimeFeatureFlags>
>
