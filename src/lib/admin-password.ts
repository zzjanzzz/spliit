import { createHash, timingSafeEqual } from 'node:crypto'

export const MAX_ADMIN_PASSWORD_BYTES = 256

export function verifyAdminPassword(
  password: string,
  configuredPassword: string,
) {
  if (Buffer.byteLength(password) > MAX_ADMIN_PASSWORD_BYTES) return false
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(password), digest(configuredPassword))
}
