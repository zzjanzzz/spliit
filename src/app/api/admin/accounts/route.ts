import { accountFormRedirect, readAccountForm } from '@/lib/account-form'
import { linkAccountParticipant } from '@/lib/account-membership'
import {
  hashAccountPassword,
  normalizeUsername,
  validAccountPassword,
} from '@/lib/account-password'
import { hasAdminSession } from '@/lib/admin-session'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { mergeGroupParticipants } from '@/lib/merge-group-participants'
import { prisma } from '@/lib/prisma'

export async function POST(request: Request) {
  if (!(await hasAdminSession())) return new Response(null, { status: 403 })
  const data = await readAccountForm(request)
  if (data instanceof Response) return data
  const intent = data.get('intent')
  const groupId = data.get('groupId') ?? ''
  const params = new URLSearchParams()
  if (isDocumentGroupId(groupId)) params.set('group', groupId)
  const status = (value: string) => {
    params.set('status', value)
    return accountFormRedirect('/admin/accounts', params)
  }
  if (intent === 'merge') {
    const sourceId = data.get('sourceId') ?? ''
    const keepId = data.get('keepId') ?? ''
    if (
      ![groupId, sourceId, keepId].every(isDocumentGroupId) ||
      data.get('confirmMerge') !== 'yes'
    )
      return status('mergeConflict')
    return status(await mergeGroupParticipants(groupId, { sourceId, keepId }))
  }
  const username = normalizeUsername(data.get('username') ?? '')
  if (!username) return status('invalidUsername')
  const account = await prisma.account.findUnique({
    where: { username },
    select: { id: true },
  })
  if (!account) return status('notFound')
  if (intent === 'link') {
    const participantId = data.get('participantId') ?? ''
    if (!isDocumentGroupId(participantId) || !isDocumentGroupId(groupId))
      return status('unavailable')
    return status(
      await linkAccountParticipant({
        accountId: account.id,
        groupId,
        participantId,
      }),
    )
  }
  if (intent !== 'reset') return new Response(null, { status: 400 })
  const password = data.get('password') ?? ''
  if (!validAccountPassword(password)) return status('invalidPassword')
  const passwordHash = await hashAccountPassword(password)
  await prisma.$transaction([
    prisma.account.update({
      where: { id: account.id },
      data: { passwordHash },
    }),
    prisma.accountSession.deleteMany({ where: { accountId: account.id } }),
  ])
  return status('reset')
}
