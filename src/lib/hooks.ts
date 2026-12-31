import { skipToken, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

export function useMediaQuery(query: string): boolean {
  const getMatches = (query: string): boolean => {
    // Prevents SSR issues
    if (typeof window !== 'undefined') {
      return window.matchMedia(query).matches
    }
    return false
  }

  const [matches, setMatches] = useState<boolean>(getMatches(query))

  function handleChange() {
    setMatches(getMatches(query))
  }

  useEffect(() => {
    const matchMedia = window.matchMedia(query)

    // Triggered at the first client-side load and if query changes
    handleChange()

    // Listen matchMedia
    if (matchMedia.addListener) {
      matchMedia.addListener(handleChange)
    } else {
      matchMedia.addEventListener('change', handleChange)
    }

    return () => {
      if (matchMedia.removeListener) {
        matchMedia.removeListener(handleChange)
      } else {
        matchMedia.removeEventListener('change', handleChange)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  return matches
}

export function useBaseUrl() {
  const [baseUrl, setBaseUrl] = useState<string | null>(null)
  useEffect(() => {
    setBaseUrl(window.location.origin)
  }, [])
  return baseUrl
}

// One entry per quoted currency. The v2 API sends back the requested date when
// it has a rate for it, and the latest available date for a future one.
type FrankfurterAPIResponse = {
  date: string
  base: string
  quote: string
  rate: number
}[]

async function fetchRates(
  url: string,
  signal: AbortSignal,
): Promise<FrankfurterAPIResponse> {
  const res = await fetch(url, { signal })
  if (!res.ok)
    throw new TypeError('Unsuccessful response from API', { cause: res })
  return res.json() as Promise<FrankfurterAPIResponse>
}

export function useCurrencyRate(
  date: Date,
  baseCurrency: string,
  targetCurrency: string,
) {
  const isValidDate = !isNaN(date.getTime())
  // `date` is a date-only value carried at UTC midnight (that is what both the
  // date picker and the DATE column produce), so it has to be read back in UTC.
  // Formatting it locally would ask for the previous day west of UTC.
  const dateString = isValidDate ? date.toISOString().slice(0, 10) : ''

  // Only send request if both currency codes are given and not the same
  const url =
    isValidDate &&
    !!baseCurrency.length &&
    !!targetCurrency.length &&
    baseCurrency !== targetCurrency &&
    `https://api.frankfurter.dev/v2/rates?date=${dateString}&base=${baseCurrency}&quotes=${targetCurrency}`
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['currencyRate', url],
    queryFn: url ? ({ signal }) => fetchRates(url, signal) : skipToken,
    staleTime: 2000,
    retry: false,
    refetchOnWindowFocus: false,
  })

  // An empty list means there is no rate for that date, e.g. a date before the
  // currency is covered.
  const rate = data?.find(({ quote }) => quote === targetCurrency)
  return {
    data: rate?.rate,
    error:
      error ??
      (rate && rate.date !== dateString ? new RangeError(rate.date) : null),
    isLoading,
    refresh: () => url && refetch(),
  }
}
