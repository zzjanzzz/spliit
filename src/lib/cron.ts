import { timingSafeEqual } from 'node:crypto'

/** Compare the scheduled job's bearer token in constant time. */
export function isValidCronAuthorization(
  authorization: string | null,
  secret: string,
) {
  const expected = Buffer.from(`Bearer ${secret}`)
  const actual = Buffer.from(authorization ?? '')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
