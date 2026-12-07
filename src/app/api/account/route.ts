import { Prisma } from '@/generated/prisma/client'
import {
  accountExpenseReturn,
  accountFormRedirect,
  readAccountForm,
} from '@/lib/account-form'
import {
  hashAccountPassword,
  normalizeUsername,
  validAccountPassword,
  verifyAccountPassword,
} from '@/lib/account-password'
import {
  endAccountSession,
  getAccount,
  startAccountSession,
} from '@/lib/account-session'
import { isDocumentGroupId } from '@/lib/expense-document-url'
import { normalizeIban } from '@/lib/iban'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { reserveUsage } from '@/lib/security-usage'

export async function POST(request: Request) {
  const data = await readAccountForm(request)
  if (data instanceof Response) return data
  const intent = data.get('intent')
  const group = data.get('group') ?? ''
  const groupId = isDocumentGroupId(group) ? group : null
  const params = new URLSearchParams()
  if (groupId) params.set('group', groupId)
  const join = !!groupId && data.get('join') === '1'
  if (join) params.set('join', '1')
  const expenseReturn = join
    ? null
    : accountExpenseReturn(groupId, data.get('expense'))
  if (expenseReturn) params.set('expense', expenseReturn.id)
  if (intent === 'register') params.set('mode', 'register')
  const status = (value: string) => {
    params.set('status', value)
    return accountFormRedirect('/account', params)
  }
  if (intent === 'logout') {
    await endAccountSession()
    return accountFormRedirect('/')
  }

  if (intent === 'iban' || intent === 'password') {
    const viewer = await getAccount()
    if (!viewer) return status('signinRequired')
    if (intent === 'iban') {
      const iban = normalizeIban(data.get('iban') ?? '')
      if (iban === null) return status('invalidIban')
      await prisma.account.update({
        where: { id: viewer.id },
        data: { iban: iban || null },
      })
      return status('saved')
    }

    const password = data.get('newPassword') ?? ''
    if (!validAccountPassword(password)) return status('invalidPassword')
    if (!(await reserveUsage('accountSignin', viewer.username)))
      return status('limited')
    const { passwordHash: previous } = await prisma.account.findUniqueOrThrow({
      where: { id: viewer.id },
      select: { passwordHash: true },
    })
    if (!(await verifyAccountPassword(data.get('password') ?? '', previous)))
      return status('invalid')
    const passwordHash = await hashAccountPassword(password)
    const changed = await prisma.$transaction(async (tx) => {
      const updated = await tx.account.updateMany({
        where: { id: viewer.id, passwordHash: previous },
        data: { passwordHash },
      })
      if (!updated.count) return false
      await tx.accountSession.deleteMany({ where: { accountId: viewer.id } })
      return true
    })
    if (!changed) return status('invalid')
    await endAccountSession()
    return status('passwordChanged')
  }

  if (intent !== 'register' && intent !== 'login')
    return new Response(null, { status: 400 })
  const username = normalizeUsername(data.get('username') ?? '')
  const password = data.get('password') ?? ''
  let account
  if (intent === 'register') {
    if (!username) return status('invalidUsername')
    if (!validAccountPassword(password)) return status('invalidPassword')
    if (!(await reserveUsage('accountSignup'))) return status('limited')
    try {
      account = await prisma.account.create({
        data: {
          id: randomId(),
          username,
          passwordHash: await hashAccountPassword(password),
        },
        select: { id: true, passwordHash: true },
      })
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return status('usernameTaken')
      throw error
    }
  } else {
    if (!(await reserveUsage('accountSignin', username ?? undefined)))
      return status('limited')
    account =
      username &&
      (await prisma.account.findUnique({
        where: { username },
        select: { id: true, passwordHash: true },
      }))
    if (
      !(await verifyAccountPassword(
        password,
        account ? account.passwordHash : undefined,
      )) ||
      !account
    )
      return status('invalid')
  }
  if (!(await startAccountSession(account.id, account.passwordHash)))
    return status('invalid')
  if (groupId && join) {
    const membership = await prisma.accountMembership.findUnique({
      where: { groupId_accountId: { groupId, accountId: account.id } },
      select: { participantId: true },
    })
    if (!membership)
      return accountFormRedirect(
        '/account',
        new URLSearchParams({ group: groupId, join: '1' }),
      )
  }
  return accountFormRedirect(
    expenseReturn?.path ??
      (groupId ? `/groups/${groupId}/expenses` : '/account'),
  )
}
