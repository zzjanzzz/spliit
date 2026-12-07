import 'server-only'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'

export async function readAccountForm(request: Request) {
  if (!isSameOriginWrite(request) || !request.headers.has('origin'))
    return new Response(null, { status: 403 })
  if (
    request.headers.get('content-type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  )
    return new Response(null, { status: 415 })
  const body = await readLimitedHttpRequest(request, 4096)
  if (body instanceof Response) return body
  return body
    ? new URLSearchParams(body.toString('utf8'))
    : new Response(null, { status: 413 })
}

export function accountFormRedirect(
  path: string,
  params = new URLSearchParams(),
) {
  const search = params.toString()
  return new Response(null, {
    status: 303,
    headers: {
      Location: search ? `${path}?${search}` : path,
      'Cache-Control': 'private, no-store',
    },
  })
}

export function accountExpenseReturn(
  groupId: string | null,
  expenseId: unknown,
) {
  if (
    !groupId ||
    !isDocumentGroupId(groupId) ||
    typeof expenseId !== 'string' ||
    !isDocumentGroupId(expenseId)
  )
    return null
  return {
    id: expenseId,
    path: `/groups/${groupId}/expenses/${expenseId}/edit?view=comments`,
  }
}
