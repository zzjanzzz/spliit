import type { SavedReceiptItems } from '@/lib/receipt-items'
import { MAX_RECEIPT_WEIGHT, splitReceiptItems } from '@/lib/receipt-split'
import { getExpenseShares, type ShareInput } from '@/lib/shares'

export type ParticipantMerge = { sourceId: string; keepId: string }

export function mergeParticipantId(
  id: string,
  { sourceId, keepId }: ParticipantMerge,
) {
  return id === sourceId ? keepId : id
}

function mergeShares(
  shares: Iterable<[string, number]>,
  merge: ParticipantMerge,
) {
  const merged = new Map<string, number>()
  for (const [id, amount] of shares) {
    const recipient = mergeParticipantId(id, merge)
    merged.set(recipient, (merged.get(recipient) ?? 0) + amount)
  }
  return merged
}

export function sameMonetaryShares(
  a: Map<string, number>,
  b: Map<string, number>,
) {
  return (
    [...a].every(([id, amount]) => (b.get(id) ?? 0) === amount) &&
    [...b].every(([id, amount]) => (a.get(id) ?? 0) === amount)
  )
}

function toPaidFor(shares: Map<string, number>) {
  return Array.from(shares, ([participantId, shares]) => ({
    participantId,
    shares,
  }))
}

export function mergeExpenseAllocation(
  expense: ShareInput,
  merge: ParticipantMerge,
) {
  const { paidFor, splitMode, amount } = expense
  const exactShares = mergeShares(getExpenseShares(expense), merge)
  if (!paidFor.some(({ participantId }) => participantId === merge.sourceId))
    return { splitMode, paidFor, exactShares }

  const combined = mergeShares(
    paidFor.map(({ participantId, shares }) => [
      participantId,
      splitMode === 'EVENLY' ? 100 : shares,
    ]),
    merge,
  )
  const proposedMode =
    splitMode === 'EVENLY' && combined.size < paidFor.length
      ? 'BY_SHARES'
      : splitMode
  const proposed = { splitMode: proposedMode, paidFor: toPaidFor(combined) }

  if (
    proposed.paidFor.every(
      ({ shares }) => shares > 0 && shares <= 2_147_483_647,
    ) &&
    sameMonetaryShares(
      exactShares,
      getExpenseShares({ ...expense, ...proposed }),
    )
  )
    return { ...proposed, exactShares }

  // A new participant ID can change the recipient of a rounding cent. If the
  // original split mode cannot express the same allocation, keep the amounts.
  const fixed = {
    splitMode: amount > 0 ? ('BY_AMOUNT' as const) : ('BY_SHARES' as const),
    paidFor: toPaidFor(exactShares)
      .filter(({ shares }) => shares !== 0)
      .map((row) => ({ ...row, shares: Math.abs(row.shares) })),
  }
  if (
    !fixed.paidFor.length ||
    fixed.paidFor.some(({ shares }) => shares > 2_147_483_647) ||
    !sameMonetaryShares(exactShares, getExpenseShares({ ...expense, ...fixed }))
  )
    return null

  return { ...fixed, exactShares }
}

export function mergeReceiptItems(
  items: SavedReceiptItems,
  merge: ParticipantMerge,
): SavedReceiptItems {
  return items.map((item) => {
    if (!item.participants.includes(merge.sourceId)) return item

    const combinedWeights = mergeShares(
      item.participants.map((id) => [id, item.weights?.[id] ?? 1]),
      merge,
    )
    const exactShares = mergeShares(splitReceiptItems([item]), merge)
    const weights = [...combinedWeights.values()].every(
      (weight) => weight <= MAX_RECEIPT_WEIGHT,
    )
      ? Object.fromEntries(
          [...combinedWeights].filter(([, weight]) => weight !== 1),
        )
      : {}
    const line = {
      name: item.name,
      amount: item.amount,
      participants: [...combinedWeights.keys()],
    }
    const proposed = {
      ...line,
      ...(Object.keys(weights).length > 0 && { weights }),
    }
    return sameMonetaryShares(exactShares, splitReceiptItems([proposed]))
      ? proposed
      : { ...line, fixedShares: Object.fromEntries(exactShares) }
  })
}
