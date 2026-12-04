'use server'

import { defaultLocale, Locale, Locales, locales } from '@/i18n/request'
import { match } from '@formatjs/intl-localematcher'
import Negotiator from 'negotiator'
import { cookies, headers } from 'next/headers'

const COOKIE_NAME = 'NEXT_LOCALE'

function getAcceptLanguageLocale(requestHeaders: Headers, locales: Locales) {
  let locale
  const languages = new Negotiator({
    headers: {
      'accept-language': requestHeaders.get('accept-language') || undefined,
    },
  }).languages()
  try {
    locale = match(languages, locales, defaultLocale)
  } catch (e) {
    // invalid language - fallback to default
    locale = defaultLocale
  }
  return locale
}

export async function getUserLocale() {
  // Prio 1: use existing cookie
  const locale = (await cookies()).get(COOKIE_NAME)?.value
  const supported = locales.find((value) => value === locale)
  if (supported) return supported

  // Prio 2: use `accept-language` header
  // Prio 3: use default locale
  return getAcceptLanguageLocale(await headers(), locales)
}

export async function setUserLocale(locale: Locale) {
  if (!locales.includes(locale)) return
  ;(await cookies()).set(COOKIE_NAME, locale, {
    httpOnly: true,
    sameSite: 'lax',
  })
}
