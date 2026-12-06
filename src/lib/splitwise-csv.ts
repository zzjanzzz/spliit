import { getCurrency } from '@/lib/currency'
import { parse } from 'csv-parse/browser/esm/sync'
import Decimal from 'decimal.js'

export const MAX_SPLITWISE_CSV_BYTES = 2 * 1024 * 1024

const maxRows = 5000
const maxParticipants = 100
const maxMinorUnits = 1_000_000_000
const columnNames = [
  ['date', 'datum', 'fecha', 'data', 'dátum'],
  ['description', 'beschreibung', 'descripción', 'descrizione', 'descrição'],
  ['category', 'kategorie', 'categoría', 'categoria', 'catégorie'],
  ['cost', 'kosten', 'coste', 'costo', 'custo', 'coût'],
  ['currency', 'währung', 'moneda', 'valuta', 'moeda', 'devise'],
]
const paymentNames = new Set([
  'payment',
  'zahlung',
  'pago',
  'pagamento',
  'paiement',
])
const totalNames = new Set([
  'total balance',
  'gesamtbilanz',
  'gesamtsaldo',
  'saldo total',
  'bilancio totale',
  'solde total',
])

type Issue =
  | 'badCsv'
  | 'badHeader'
  | 'badParticipants'
  | 'tooManyRows'
  | 'badRow'
  | 'badDate'
  | 'badCurrency'
  | 'badMoney'
  | 'unbalanced'
  | 'noExpenses'

export class SplitwiseCsvError extends Error {
  constructor(
    readonly issue: Issue,
    readonly line?: number,
  ) {
    super(issue)
  }
}

type Share = { participant: number; shares: number }
type SplitwiseExpense = {
  title: string
  date: string
  category: string
  payment: boolean
  amount: number
  paidBy: number
  paidFor: Share[]
}

type Ledger = {
  currency: string
  expenses: SplitwiseExpense[]
  balances: number[]
  transactions: number
  payments: number
  multiplePayers: number
  rounded: number
  footerDiffers: boolean
}

type CsvRow = { record: string[]; info: { lines: number } }
const normalize = (value: string | undefined) =>
  value?.trim().toLowerCase() ?? ''

function readCsv(csv: string) {
  // Standard exports use commas. Editors can save the same columns using
  // semicolons or tabs, and German spreadsheets can use decimal commas.
  const text = csv.replace(/^\uFEFF/, '')
  const header = text.trimStart().split(/\r?\n/, 1)[0]
  const delimiter = header.match(/^"?[^",;\t]*"?([,;\t])/)?.[1] ?? ','
  try {
    return parse(text, {
      delimiter,
      info: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 16_384,
    }) as unknown as CsvRow[]
  } catch (error) {
    const line =
      typeof error === 'object' &&
      error &&
      'lines' in error &&
      typeof error.lines === 'number'
        ? error.lines
        : undefined
    throw new SplitwiseCsvError('badCsv', line)
  }
}

function readDate(input: string, line: number) {
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(input)
  const date = local
    ? `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}`
    : input
  if (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) {
    const instant = new Date(date)
    if (
      Number.isFinite(instant.getTime()) &&
      instant.toISOString().startsWith(date)
    )
      return date
  }
  throw new SplitwiseCsvError('badDate', line)
}

function readMoney(value: string, decimals: number, line: number) {
  if (!value) return 0
  if (!/^[+-]?\d{1,15}(?:[.,]\d{1,10})?$/.test(value))
    throw new SplitwiseCsvError('badMoney', line)
  const amount = new Decimal(value.replace(',', '.')).times(10 ** decimals)
  if (!amount.isInteger() || amount.abs().greaterThan(maxMinorUnits))
    throw new SplitwiseCsvError('badMoney', line)
  return amount.toNumber()
}

function allocateExpenses(
  transaction: Pick<
    SplitwiseExpense,
    'title' | 'date' | 'category' | 'payment'
  >,
  amount: number,
  net: number[],
  line: number,
) {
  const direction = Math.sign(amount)
  const creditors: Share[] = []
  const debtors: Share[] = []
  net.forEach((value, participant) => {
    const balance = direction * value
    if (balance > 0) creditors.push({ participant, shares: balance })
    if (balance < 0) debtors.push({ participant, shares: -balance })
  })
  creditors.sort((a, b) => b.shares - a.shares)
  debtors.sort((a, b) => b.shares - a.shares)

  const credit = creditors.reduce((sum, entry) => sum + entry.shares, 0)
  const debt = debtors.reduce((sum, entry) => sum + entry.shares, 0)
  const cost = Math.abs(amount)
  const shared = Math.min(credit, debt, cost)

  // Some exports round the two sides of a single transaction independently.
  // Keep the original cost and reconcile at most one minor unit on either side.
  if (!shared || Math.max(credit, debt) - shared > 1)
    throw new SplitwiseCsvError('unbalanced', line)
  creditors[0].shares -= credit - shared
  debtors[0].shares -= debt - shared
  const ownShare = cost - shared

  // A single Spliit entry has one payer. The CSV exposes only the net amounts.
  // Allocate the unobservable portion to the largest creditor's own share.
  const expenses: SplitwiseExpense[] = []
  let currentDebtor = 0
  for (const [index, creditor] of creditors
    .filter(({ shares }) => shares > 0)
    .entries()) {
    let remaining = creditor.shares
    const paidFor: Share[] = []
    while (remaining > 0) {
      const debtor = debtors[currentDebtor]
      const shares = Math.min(remaining, debtor.shares)
      if (shares) paidFor.push({ participant: debtor.participant, shares })
      debtor.shares -= shares
      remaining -= shares
      if (debtor.shares === 0) currentDebtor++
    }
    const self = index === 0 ? ownShare : 0
    if (self) paidFor.push({ participant: creditor.participant, shares: self })
    expenses.push({
      ...transaction,
      amount: direction * (creditor.shares + self),
      paidBy: creditor.participant,
      paidFor,
    })
  }
  return { expenses, rounded: credit !== shared || debt !== shared }
}

export function parseSplitwiseCsv(csv: string) {
  const [header, ...rows] = readCsv(csv)
  if (
    !header ||
    !columnNames.every((names, i) =>
      names.includes(normalize(header.record[i])),
    )
  )
    throw new SplitwiseCsvError('badHeader', header?.info.lines)

  const participants = header.record
    .slice(columnNames.length)
    .map((name) => name.trim())
  if (
    !participants.length ||
    participants.length > maxParticipants ||
    participants.some(
      (name) => !name || name.length > 50 || name.includes('\0'),
    ) ||
    new Set(participants).size !== participants.length
  )
    throw new SplitwiseCsvError('badParticipants', header.info.lines)

  if (rows.length > maxRows) throw new SplitwiseCsvError('tooManyRows')

  const ledgers = new Map<string, Ledger>()
  const footers = new Map<string, number[]>()
  let skipped = 0
  for (const { record: cells, info } of rows) {
    const line = info.lines
    const record = cells.map((value) => value.trim())
    const [
      date = '',
      title = '',
      category = '',
      cost = '',
      currencyLabel = '',
    ] = record
    if (
      record.every((value) => !value) ||
      (/^(note|hinweis|nota|remarque)\s*:/i.test(date) &&
        record.slice(1).every((value) => !value))
    )
      continue
    if (
      record.length !== header.record.length ||
      !title ||
      title.length > 200 ||
      category.length > 200 ||
      record.some((value) => value.includes('\0'))
    )
      throw new SplitwiseCsvError('badRow', line)

    const currency = getCurrency(currencyLabel.toUpperCase())
    if (!currency.code) throw new SplitwiseCsvError('badCurrency', line)
    const net = record
      .slice(columnNames.length)
      .map((value) => readMoney(value, currency.decimal_digits, line))
    if (!cost && totalNames.has(normalize(title))) {
      footers.set(currency.code, net)
      continue
    }

    const transactionDate = readDate(date, line)
    const amount = readMoney(cost, currency.decimal_digits, line)
    const payment = paymentNames.has(normalize(category))
    const noNetChange = net.every((value) => value === 0)
    if (noNetChange && (amount === 0 || participants.length > 1 || payment)) {
      skipped++
      continue
    }
    if (amount === 0) throw new SplitwiseCsvError('unbalanced', line)

    const transaction = { title, date: transactionDate, category, payment }
    const { expenses, rounded } = noNetChange
      ? {
          expenses: [
            {
              ...transaction,
              amount,
              paidBy: 0,
              paidFor: [{ participant: 0, shares: Math.abs(amount) }],
            },
          ],
          rounded: false,
        }
      : allocateExpenses(transaction, amount, net, line)
    const ledger = ledgers.get(currency.code) ?? {
      currency: currency.code,
      expenses: [],
      balances: participants.map(() => 0),
      transactions: 0,
      payments: 0,
      multiplePayers: 0,
      rounded: 0,
      footerDiffers: false,
    }
    ledgers.set(currency.code, ledger)
    ledger.expenses.push(...expenses)
    ledger.transactions++
    if (payment) ledger.payments++
    if (expenses.length > 1) ledger.multiplePayers++
    if (rounded) ledger.rounded++
    for (const expense of expenses) {
      ledger.balances[expense.paidBy] += expense.amount
      for (const { participant, shares } of expense.paidFor)
        ledger.balances[participant] -= Math.sign(expense.amount) * shares
    }
  }

  if (!ledgers.size) throw new SplitwiseCsvError('noExpenses')
  for (const ledger of ledgers.values()) {
    const footer = footers.get(ledger.currency)
    ledger.footerDiffers =
      footer?.some((amount, index) => amount !== ledger.balances[index]) ??
      false
  }
  return { participants, ledgers: [...ledgers.values()], skipped }
}

export type SplitwiseImport = ReturnType<typeof parseSplitwiseCsv>
