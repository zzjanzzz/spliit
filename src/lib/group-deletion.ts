import { deleteGroupDocumentImages } from '@/lib/expense-document-storage'
import { prisma } from '@/lib/prisma'

export type PurgeResult = {
  purgedGroupIds: string[]
  failedGroupIds: string[]
}

/**
 * Permanently deletes every group whose deletion grace period has ended, with
 * all its data and uploaded documents. A group that fails is left in place, so
 * the next run retries it.
 */
export async function purgeScheduledGroups(
  now = new Date(),
): Promise<PurgeResult> {
  const groups = await prisma.group.findMany({
    where: { deleteAt: { lte: now } },
    select: { id: true },
  })

  const result: PurgeResult = { purgedGroupIds: [], failedGroupIds: [] }
  for (const { id } of groups) {
    try {
      await purgeGroup(id, now)
      result.purgedGroupIds.push(id)
    } catch (error) {
      console.error(`Failed to purge group ${id}`, error)
      result.failedGroupIds.push(id)
    }
  }
  return result
}

async function purgeGroup(groupId: string, now: Date) {
  // The group can no longer be restored. Remove its whole directory, which
  // also contains files from cancelled scans and detached documents.
  await deleteGroupDocumentImages(groupId)

  // Documents are detached when the expense is deleted, so delete them first.
  await prisma.$transaction([
    prisma.expenseDocument.deleteMany({
      where: { Expense: { groupId } },
    }),
    prisma.group.delete({ where: { id: groupId, deleteAt: { lte: now } } }),
  ])
}
