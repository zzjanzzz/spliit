import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { effectiveBaseUrl, env } from '@/lib/env'
import { prisma } from '@/lib/prisma'
import { cookies } from 'next/headers'

const sessionDurationMs = 12 * 60 * 60 * 1000
const secure = new URL(effectiveBaseUrl).protocol === 'https:'
const cookieName = secure ? '__Host-spliit-admin' : 'spliit-admin'
const cookieOptions = {
  httpOnly: true,
  secure,
  sameSite: 'strict',
  path: '/',
} as const
const tokenPattern = /^[A-Za-z0-9_-]{43}$/

function tokenHash(token: string | undefined) {
  if (!env.SPLIIT_ADMIN_PASSWORD || !token || !tokenPattern.test(token))
    return null
  // Changing the configured credentials invalidates existing cookies.
  return createHash('sha256')
    .update(env.SPLIIT_ADMIN_USERNAME)
    .update('\0')
    .update(env.SPLIIT_ADMIN_PASSWORD)
    .update('\0')
    .update(token)
    .digest('hex')
}

export async function hasAdminSession() {
  const hash = tokenHash((await cookies()).get(cookieName)?.value)
  if (!hash) return false
  return !!(await prisma.adminSession.findUnique({
    where: { tokenHash: hash, expiresAt: { gt: new Date() } },
    select: { tokenHash: true },
  }))
}

export async function startAdminSession() {
  const jar = await cookies()
  const previous = tokenHash(jar.get(cookieName)?.value)
  const token = randomBytes(32).toString('base64url')
  const hash = tokenHash(token)
  if (!hash) throw new Error('Admin credentials are missing.')
  const expiresAt = new Date(Date.now() + sessionDurationMs)
  await prisma.$transaction([
    prisma.adminSession.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date() } },
          ...(previous ? [{ tokenHash: previous }] : []),
        ],
      },
    }),
    prisma.adminSession.create({ data: { tokenHash: hash, expiresAt } }),
  ])
  jar.set(cookieName, token, { ...cookieOptions, expires: expiresAt })
}

export async function endAdminSession() {
  const jar = await cookies()
  const hash = tokenHash(jar.get(cookieName)?.value)
  if (hash) await prisma.adminSession.deleteMany({ where: { tokenHash: hash } })
  jar.set(cookieName, '', { ...cookieOptions, maxAge: 0 })
}
