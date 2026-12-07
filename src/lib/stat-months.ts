const MAX_CHART_BUCKETS = 120

export function monthIndex(date: Date) {
  return date.getUTCFullYear() * 12 + date.getUTCMonth()
}

export function monthKey(index: number) {
  const year = Math.floor(index / 12)
  const month = index - year * 12 + 1
  const isoYear =
    year >= 0 && year <= 9999
      ? String(year).padStart(4, '0')
      : `${year < 0 ? '-' : '+'}${String(Math.abs(year)).padStart(6, '0')}`
  return `${isoYear}-${String(month).padStart(2, '0')}`
}

export function monthBuckets(first: number, last: number) {
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first > last
  )
    return { buckets: [], bucketFor: () => undefined }
  const span = last - first + 1
  // Longer views use calendar-year buckets (or multiples of a year) and
  // keep every transaction without allocating a row for every empty month.
  const width =
    span <= MAX_CHART_BUCKETS
      ? 1
      : 12 * Math.ceil(span / (12 * (MAX_CHART_BUCKETS - 1)))
  const anchor = width === 1 ? first : Math.floor(first / 12) * 12
  const count = Math.min(
    MAX_CHART_BUCKETS,
    Math.ceil((last - anchor + 1) / width),
  )
  const buckets = Array.from({ length: count }, (_, i) => {
    const start = Math.max(first, anchor + i * width)
    const end = Math.min(last, anchor + (i + 1) * width - 1)
    return { start, end }
  })
  return {
    buckets,
    bucketFor: (index: number) =>
      index >= first && index <= last
        ? buckets[Math.floor((index - anchor) / width)]
        : undefined,
  }
}
