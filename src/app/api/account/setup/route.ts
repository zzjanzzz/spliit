import { readAccountForm } from '@/lib/account-form'
import { validAccountPassword } from '@/lib/account-password'
import { setInitialAccountPassword } from '@/lib/account-setup'

const headers = { 'Cache-Control': 'private, no-store' }

export async function POST(request: Request) {
  const data = await readAccountForm(request)
  if (data instanceof Response) return data
  const password = data.get('password') ?? ''
  if (!validAccountPassword(password))
    return Response.json(
      { status: 'invalidPassword' },
      { status: 400, headers },
    )
  const username = await setInitialAccountPassword(
    data.get('token') ?? '',
    password,
  )
  if (!username)
    return Response.json({ status: 'invalidLink' }, { status: 410, headers })
  return Response.json({ username }, { headers })
}
