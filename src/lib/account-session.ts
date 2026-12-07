import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { effectiveBaseUrl } from '@/lib/env'
import { prisma } from '@/lib/prisma'
import { cookies } from 'next/headers'
import { cache } from 'react'

const secure = new URL(effectiveBaseUrl).protocol === 'https:'
const cookieName = secure ? '__Host-spliit-account' : 'spliit-account'
const cookieOptions = {
  httpOnly: true,
  secure,
  sameSite: 'lax',
  path: '/',
} as const
const sessionDurationMs = 30 * 24 * 60 * 60 * 1000

function tokenHash(token?: string) {
  return token && /^[A-Za-z0-9_-]{43}$/.test(token)
    ? createHash('sha256').update(token).digest('hex')
    : null
}

export const getAccount = cache(async () => {
  const hash = tokenHash((await cookies()).get(cookieName)?.value)
  if (!hash) return null
  const session = await prisma.accountSession.findUnique({
    where: { tokenHash: hash, expiresAt: { gt: new Date() } },
    select: { account: { select: { id: true, username: true } } },
  })
  return session?.account ?? null
})

export async function startAccountSession(
  accountId: string,
  passwordHash: string,
) {
  const jar = await cookies()
  const previous = tokenHash(jar.get(cookieName)?.value)
  const token = randomBytes(32).toString('base64url')
  const hash = tokenHash(token)!
  const expiresAt = new Date(Date.now() + sessionDurationMs)

  const started = await prisma.$transaction(async (tx) => {
    // Match the hash under the same row lock used by a password reset.
    const [account] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Account" WHERE id = ${accountId} AND "passwordHash" = ${passwordHash} FOR UPDATE
    `
    if (!account) return false
    await tx.accountSession.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date() } },
          ...(previous ? [{ tokenHash: previous }] : []),
        ],
      },
    })
    await tx.accountSession.create({
      data: { tokenHash: hash, accountId, expiresAt },
    })
    return true
  })
  if (started)
    jar.set(cookieName, token, { ...cookieOptions, expires: expiresAt })
  return started
}

export async function endAccountSession() {
  const jar = await cookies()
  const hash = tokenHash(jar.get(cookieName)?.value)
  if (hash)
    await prisma.accountSession.deleteMany({ where: { tokenHash: hash } })
  jar.set(cookieName, '', { ...cookieOptions, maxAge: 0 })
}
