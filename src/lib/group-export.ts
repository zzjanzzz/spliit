import { availableGroup } from '@/lib/group-availability'
import { reserveUsage } from '@/lib/security-usage'

// Both export routes materialize their result before sending it. Bound the
// nested queries as well as the request rate.
export const MAX_EXPORT_EXPENSES = 1000
export const MAX_EXPORT_ACTIVITIES = 5000
export const MAX_EXPORT_PARTICIPANTS = 100

export async function checkGroupExport(groupId: string) {
  if (!(await availableGroup(groupId)))
    return new Response(null, { status: 404 })
  if (!(await reserveUsage('exports', groupId))) {
    return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  }
}

export function exportTooLarge() {
  return Response.json(
    { error: 'This group is too large to export.' },
    { status: 413 },
  )
}
