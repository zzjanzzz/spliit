import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { hashAccountPassword } from '@/lib/account-password'
import { effectiveBaseUrl } from '@/lib/env'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'

const setupLifetimeMs = 24 * 60 * 60 * 1000
const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex')

export async function issueAccountSetupLink(username: string, renew: boolean) {
  const token = randomBytes(32).toString('base64url')
  const setup = {
    setupTokenHash: hashToken(token),
    setupTokenExpiresAt: new Date(Date.now() + setupLifetimeMs),
  }
  const { count } = renew
    ? await prisma.account.updateMany({
        where: { username, passwordHash: null },
        data: setup,
      })
    : await prisma.account.createMany({
        data: { id: randomId(), username, ...setup },
        skipDuplicates: true,
      })
  if (!count) {
    return {
      status: renew ? ('notPending' as const) : ('usernameTaken' as const),
    }
  }
  // The fragment stays out of HTTP requests and access logs. The form submits
  // it in the request body only when the user chooses a password.
  const link = new URL('/account/setup', effectiveBaseUrl)
  link.hash = token
  return { link: link.href }
}

export async function setInitialAccountPassword(
  token: string,
  password: string,
) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const setupTokenHash = hashToken(token)
  const account = await prisma.account.findUnique({
    where: {
      setupTokenHash,
      passwordHash: null,
      setupTokenExpiresAt: { gt: new Date() },
    },
    select: { id: true, username: true },
  })
  if (!account) return null
  const passwordHash = await hashAccountPassword(password)
  // Only one request can consume the token, even if a link is used or renewed
  // while a previous request is still hashing the password.
  const { count } = await prisma.account.updateMany({
    where: {
      id: account.id,
      setupTokenHash,
      passwordHash: null,
      setupTokenExpiresAt: { gt: new Date() },
    },
    data: { passwordHash, setupTokenHash: null, setupTokenExpiresAt: null },
  })
  return count ? account.username : null
}
