export function normalizeIban(value: string) {
  const iban = value.replace(/\s/g, '').toUpperCase()
  if (!iban) return ''
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return null

  let remainder = 0
  for (const character of iban.slice(4) + iban.slice(0, 4)) {
    const code = character.charCodeAt(0)
    remainder =
      code >= 65
        ? (remainder * 100 + code - 55) % 97
        : (remainder * 10 + code - 48) % 97
  }
  return remainder === 1 ? iban : null
}
