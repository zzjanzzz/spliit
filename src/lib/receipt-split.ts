import { getExpenseShares } from '@/lib/shares'

export const MAX_RECEIPT_ITEMS = 100
export const MAX_RECEIPT_AMOUNT = 10_000_000
export const MAX_RECEIPT_MINOR_UNITS = 2_147_483_647
export const MAX_RECEIPT_WEIGHT = 999

export function priceAfterDiscount(
  price: number | null,
  discount: number | null,
) {
  if (price === null || discount === null || discount >= 0 || price < -discount)
    return null
  return price + discount
}

type AssignedItem = {
  amount: number
  participants: string[]
  weights?: Record<string, number>
  fixedShares?: Record<string, number>
}

/** Item prices and participant totals use integer minor units. */
export function splitReceiptItems(items: AssignedItem[]) {
  const totals = new Map<string, number>()
  for (const { amount, participants, weights, fixedShares } of items) {
    const shares = fixedShares
      ? Object.entries(fixedShares)
      : getExpenseShares({
          amount,
          splitMode: 'BY_SHARES',
          paidFor: Array.from(new Set(participants), (participantId) => ({
            participantId,
            shares:
              weights && Object.hasOwn(weights, participantId)
                ? weights[participantId]
                : 1,
          })),
        })
    for (const [id, share] of shares) {
      totals.set(id, (totals.get(id) ?? 0) + share)
    }
  }
  return totals
}

export function parseReceiptShares(
  entries: string[],
  participantIds: string[],
  amount: number,
) {
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    amount > MAX_RECEIPT_MINOR_UNITS ||
    !entries.length ||
    entries.length > participantIds.length
  ) {
    return null
  }

  const shares = new Map<string, number>()
  for (const entry of entries) {
    const [id, value, extra] = entry.split(':')
    if (
      extra !== undefined ||
      !participantIds.includes(id) ||
      shares.has(id) ||
      !/^\d+$/.test(value ?? '')
    ) {
      return null
    }
    const units = Number(value)
    if (!Number.isSafeInteger(units) || units < 1 || units > amount) return null
    shares.set(id, units)
  }

  const sum = Array.from(shares.values()).reduce(
    (total, units) => total + units,
    0,
  )
  return sum === amount ? shares : null
}
