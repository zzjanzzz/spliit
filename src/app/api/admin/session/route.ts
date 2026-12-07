import { createHash } from 'node:crypto'
import { SocketAddress } from 'node:net'
import { verifyAdminPassword } from '@/lib/admin-password'
import { endAdminSession, startAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'
import { readLimitedHttpRequest } from '@/lib/request-body'
import { isSameOriginWrite } from '@/lib/request-origin'
import { reserveUsage } from '@/lib/security-usage'

function adminRedirect(location = '/admin') {
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'private, no-store' },
  })
}

export async function POST(request: Request) {
  if (!isSameOriginWrite(request) || !request.headers.has('origin')) {
    return new Response(null, { status: 403 })
  }
  if (
    request.headers.get('content-type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  ) {
    return new Response(null, { status: 415 })
  }
  const body = await readLimitedHttpRequest(request, 4096)
  if (body instanceof Response) return body
  if (!body) return new Response(null, { status: 413 })
  const data = new URLSearchParams(body.toString('utf8'))
  if (data.get('intent') === 'logout') {
    await endAdminSession()
    return adminRedirect()
  }
  const configuredPassword = env.SPLIIT_ADMIN_PASSWORD
  if (!configuredPassword) return adminRedirect()
  const ipHeader = env.SPLIIT_ADMIN_CLIENT_IP_HEADER
  const ip = ipHeader ? request.headers.get(ipHeader)?.trim() : undefined
  // Only trust a single address from a header explicitly managed by the
  // deployment's reverse proxy. Forwarded address lists are never used.
  const address =
    ip && SocketAddress.parse(ip.includes(':') ? `[${ip}]:0` : `${ip}:0`)
  if (ipHeader && !address) return new Response(null, { status: 403 })
  const source = address
    ? createHash('sha256').update(address.address).digest('hex')
    : undefined
  if (!(await reserveUsage('adminSignin', source)))
    return adminRedirect('/admin?signin=limited')
  const password = data.get('password') ?? ''
  if (
    !verifyAdminPassword(password, configuredPassword) ||
    data.get('username') !== env.SPLIIT_ADMIN_USERNAME
  ) {
    return adminRedirect('/admin?signin=invalid')
  }
  await startAdminSession()
  return adminRedirect()
}
