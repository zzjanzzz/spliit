import { effectiveBaseUrl } from '@/lib/env'

export function isSameOriginWrite(request: Request) {
  const site = request.headers.get('sec-fetch-site')
  if (site === 'cross-site') return false
  if (site === 'same-origin') return true
  const origin = request.headers.get('origin')
  if (!origin) return true

  // Browsers send Origin for writes. BASE_URL covers a deployment behind a
  // reverse proxy that changes the internal origin of the upstream request.
  return (
    origin === URL.parse(request.url)?.origin ||
    origin === URL.parse(effectiveBaseUrl)?.origin
  )
}
