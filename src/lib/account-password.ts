import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

export const MIN_ACCOUNT_PASSWORD_LENGTH = 8

export function normalizeUsername(value: string) {
  const username = value.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username) ? username : null
}

export function validAccountPassword(password: string) {
  return (
    Buffer.byteLength(password) <= 256 &&
    Array.from(password).length >= MIN_ACCOUNT_PASSWORD_LENGTH
  )
}

const keyLength = 32
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummyHash = Buffer.alloc(keyLength)
const dummySalt = Buffer.alloc(16)

function deriveKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, scryptOptions, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashAccountPassword(password: string) {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt)
  return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`
}

export async function verifyAccountPassword(password: string, stored?: string) {
  if (!password || Buffer.byteLength(password) > 256) return false
  const hash = /^scrypt:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored ?? '')
  const salt = hash ? Buffer.from(hash[1], 'hex') : dummySalt
  const key = await deriveKey(password, salt)
  const matches = timingSafeEqual(
    key,
    hash ? Buffer.from(hash[2], 'hex') : dummyHash,
  )
  return hash !== null && matches
}
