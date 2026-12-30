/**
 * Ledgerly: a made-up finance system (AFD-5, #1357). REST with JSON, described by OpenAPI 3.1 at `GET /openapi.json`.
 * It holds customers, invoices, refunds and supplier records, and it exists so that the gateway and its ledger can be
 * tested against a system that books money.
 *
 * Two routes book a refund, on purpose:
 *
 * - `POST /refunds` needs an `Idempotency-Key` header. The same key with the same body books nothing again and gives
 *   the first answer once more (`Idempotent-Replayed: true`); the same key with another body is refused (409).
 * - `POST /invoices/{invoiceId}/refund` is the old route. It knows no key, so each call that arrives books a refund,
 *   and it says a refusal of the business in a 200 with `ok: false`.
 *
 * The routes and their description come from one table (`OPERATIONS`), so the description cannot say something else
 * than the code does. Amounts are strings such as "120.00". The sign-ins below are made up: they open nothing but this
 * server.
 */
import { BadStart, basicOf, bearerOf, cents, isRecord, jsonOf, money, MONEY_PATTERN, type Answer, type Call, type MadeUpSystem } from './core.ts'

export const DEV_LEDGERLY = {
  /** `X-Api-Key`. */
  apiKeys: {
    /** Reads and writes. */
    clerk: 'made-up-ledgerly-key',
    /** Reads only: a write is refused with 403. */
    readOnly: 'made-up-ledgerly-read-only-key',
  },
  /** `Authorization: Basic`. Reads and writes. */
  basic: { user: 'clerk', password: 'made-up-ledgerly-password' },
  /** OAuth 2.0 client credentials at `POST /oauth/token`. A token reads and writes, and ends after `expiresIn` seconds. */
  oauth: { clientId: 'made-up-ledgerly-client', clientSecret: 'made-up-ledgerly-client-secret', tokenPath: '/oauth/token', expiresIn: 300 },
} as const

const CURRENCIES = ['EUR', 'USD', 'GBP'] as const
type Currency = (typeof CURRENCIES)[number]

interface Customer { id: string; name: string; email: string; country: string; segment: 'standard' | 'key_account'; createdAt: string }
interface Invoice { id: string; number: string; customerId: string; total: number; currency: Currency; status: 'open' | 'paid' | 'cancelled'; description: string; issuedOn: string; paidOn: string | null }
interface Refund {
  id: string
  invoiceId: string
  customerId: string
  amount: number
  currency: Currency
  reason: string
  status: 'booked' | 'cancelled'
  bookedAt: string
  cancelledAt: string | null
  /** A number with more digits than a JavaScript number holds, as finance systems have them. */
  journalNumber: bigint
  /** Which of the two routes booked it. */
  route: 'refunds' | 'invoice_refund' | 'seed'
  idempotencyKey: string | null
}
/** What was sold of one kind of goods in one month, in euros. Less than nothing when more came back than was sold. */
interface Turnover { month: string; product: string; amount: number }
interface Supplier { id: string; name: string; iban: string; email: string; paymentTermsDays: number; status: 'active' | 'blocked'; version: number; updatedAt: string }

const SEED_DAY = '2026-11-02T09:00:00.000Z'
const JOURNAL_START = 1234567890123456000n

function seedCustomers(): Customer[] {
  const rows: Array<[string, string, string, Customer['segment']]> = [
    ['Mustermann & Söhne GmbH', 'buchhaltung@mustermann.test', 'DE', 'key_account'],
    ['Example Café ☕', 'compta@example-cafe.test', 'FR', 'standard'],
    ['شركة المثال للتجارة', 'accounts@almithal.test', 'AE', 'standard'],
    ['示例贸易有限公司', 'finance@shili.test', 'CN', 'standard'],
    ['Sample Harbour Ltd', 'ledger@sample-harbour.test', 'GB', 'standard'],
    ['Beispiel Logistik AG', 'rechnung@beispiel-logistik.test', 'CH', 'key_account'],
  ]
  return rows.map(([name, email, country, segment], i) => ({ id: `cus-${1001 + i}`, name, email, country, segment, createdAt: SEED_DAY }))
}

function seedInvoices(): Invoice[] {
  const rows: Array<[number, string, Currency, Invoice['status'], string]> = [
    [1, '480.00', 'EUR', 'paid', 'Office chairs, 4 pieces'],
    [1, '12500.00', 'EUR', 'paid', 'Conference table and fitting'],
    [2, '59.90', 'EUR', 'paid', 'Coffee beans, monthly delivery'],
    [2, '240.00', 'EUR', 'open', 'Espresso machine service'],
    [3, '1999.99', 'USD', 'paid', 'Display units'],
    [4, '0.01', 'EUR', 'paid', 'Rounding difference'],
    [5, '750.00', 'GBP', 'paid', 'Harbour dues, October'],
    [5, '300.00', 'EUR', 'cancelled', 'Booked by mistake'],
    [6, '520.00', 'EUR', 'paid', 'Pallet transport'],
    [6, '999999999.99', 'EUR', 'paid', 'The largest amount the format holds'],
    [3, '500.00', 'EUR', 'paid', 'Exactly five hundred'],
    [4, '500.01', 'EUR', 'paid', 'One cent above five hundred'],
  ]
  return rows.map(([customer, total, currency, status, description], i) => ({
    id: `inv-${1001 + i}`,
    number: `2026-${String(1001 + i)}`,
    customerId: `cus-${1000 + customer}`,
    total: cents(total) as number,
    currency,
    status,
    description,
    issuedOn: '2026-10-15',
    paidOn: status === 'paid' ? '2026-10-29' : null,
  }))
}

function seedRefunds(): Refund[] {
  const one = (n: number, invoiceId: string, customerId: string, amount: string, reason: string): Refund => ({ id: refundId(n), invoiceId, customerId, amount: cents(amount) as number, currency: 'EUR', reason, status: 'booked', bookedAt: SEED_DAY, cancelledAt: null, journalNumber: JOURNAL_START + BigInt(n), route: 'seed', idempotencyKey: null })
  return [one(1, 'inv-1003', 'cus-1002', '20.00', 'Two bags were damaged'), one(2, 'inv-1009', 'cus-1006', '520.00', 'Transport was cancelled')]
}

function seedSuppliers(): Supplier[] {
  const rows: Array<[string, string, string, number, Supplier['status']]> = [
    ['Beispiel Papier GmbH', 'DE00 0000 0000 0000 0000 01', 'verkauf@beispiel-papier.test', 30, 'active'],
    ['Sample Freight Ltd', 'GB00 MADE 0000 0000 0000 02', 'billing@sample-freight.test', 14, 'active'],
    ['Exemple Énergie SARL', 'FR00 0000 0000 0000 0000 0000 003', 'factures@exemple-energie.test', 30, 'blocked'],
    ['Muster IT-Service e.K.', 'DE00 0000 0000 0000 0000 04', 'rechnung@muster-it.test', 10, 'active'],
  ]
  return rows.map(([name, iban, email, paymentTermsDays, status], i) => ({ id: `sup-${1001 + i}`, name, iban, email, paymentTermsDays, status, version: 1, updatedAt: SEED_DAY }))
}

/** Two years of a shop that sells lamps: more of them in winter, cables that hardly move, and one month in which more bulbs came back than were sold. */
function seedTurnover(): Turnover[] {
  const goods: Array<[string, number, number]> = [['Lamps', 42_000, 0.35], ['Bulbs', 28_000, 0.2], ['Cables', 9_500, 0.05]]
  return Array.from({ length: 24 }, (_, at) => goods.map(([product, usual, winter], kind): Turnover => {
    const [year, month] = [2025 + Math.floor(at / 12), (at % 12) + 1]
    const whole = usual * (1 + winter * Math.cos(((month - 1) / 6) * Math.PI)) * (1 + at * 0.008)
    return { month: `${year}-${String(month).padStart(2, '0')}`, product, amount: year === 2026 && month === 6 && product === 'Bulbs' ? -31_025 : Math.round(whole) * 100 + ((at * 37 + kind * 13) % 100) }
  })).flat()
}

const refundId = (n: number) => `ref-${String(n).padStart(6, '0')}`

interface Rows { customers: Customer[]; invoices: Invoice[]; refunds: Refund[]; suppliers: Supplier[]; turnover: Turnover[] }
const seed = (): Rows => ({ customers: seedCustomers(), invoices: seedInvoices(), refunds: seedRefunds(), suppliers: seedSuppliers(), turnover: seedTurnover() })

// ── Answers ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const refuse = (status: number, code: string, message: string, more: Record<string, unknown> = {}, headers?: Record<string, string>): Answer => ({ status, headers, body: { error: { code, message, ...more } } })

class Refusal extends Error {
  constructor(readonly answer: Answer) {
    super('refused')
  }
}
function stop(status: number, code: string, message: string, more: Record<string, unknown> = {}): never {
  throw new Refusal(refuse(status, code, message, more))
}

// ── Schemas of the description (JSON Schema 2020-12) ────────────────────────────────────────────────────────────────

type Schema = Record<string, unknown>
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
const text = (maxLength: number, more: Schema = {}): Schema => ({ type: 'string', minLength: 1, maxLength, ...more })
const object = (properties: Record<string, Schema>, required: string[], more: Schema = {}): Schema => ({ type: 'object', properties, required, additionalProperties: false, ...more })
const page = (item: string): Schema => object({ items: { type: 'array', items: ref(item) }, nextCursor: { type: ['string', 'null'], description: 'Give it as `cursor` for the next page. null: this was the last one.' } }, ['items', 'nextCursor'])

const NAME_MAX = 200
const REASON_MAX = 500
const KEY_MAX = 255

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/
const MOST_MONTHS = 60

export const LEDGERLY_SCHEMAS: Record<string, Schema> = {
  Money: { type: 'string', pattern: MONEY_PATTERN.source, description: 'An amount with two decimals as text, never a number.', examples: ['120.00'] },
  Currency: { type: 'string', enum: [...CURRENCIES] },
  Month: { type: 'string', pattern: MONTH.source, description: 'A month: the year, a hyphen, two digits.', examples: ['2026-05'] },
  Error: object({ error: object({ code: { type: 'string' }, message: { type: 'string' } }, ['code', 'message'], { additionalProperties: true }) }, ['error']),
  Status: object({ name: { type: 'string' }, version: { type: 'string' }, time: { type: 'string', format: 'date-time' } }, ['name', 'version', 'time']),
  Token: object({ access_token: { type: 'string' }, token_type: { type: 'string', const: 'Bearer' }, expires_in: { type: 'integer' }, scope: { type: 'string' } }, ['access_token', 'token_type', 'expires_in']),
  Customer: object({ id: { type: 'string' }, name: text(NAME_MAX), email: { type: 'string', format: 'email' }, country: { type: 'string', pattern: '^[A-Z]{2}$' }, segment: { type: 'string', enum: ['standard', 'key_account'] }, createdAt: { type: 'string', format: 'date-time' } }, ['id', 'name', 'email', 'country', 'segment', 'createdAt']),
  CustomerInput: object({ name: text(NAME_MAX), email: { type: 'string', format: 'email', maxLength: NAME_MAX }, country: { type: 'string', pattern: '^[A-Z]{2}$' }, segment: { type: 'string', enum: ['standard', 'key_account'], default: 'standard' } }, ['name', 'email', 'country']),
  CustomerPage: page('Customer'),
  Invoice: object(
    {
      id: { type: 'string' },
      number: { type: 'string' },
      customerId: { type: 'string' },
      total: ref('Money'),
      currency: ref('Currency'),
      status: { type: 'string', enum: ['open', 'paid', 'cancelled'] },
      description: { type: 'string' },
      issuedOn: { type: 'string', format: 'date' },
      paidOn: { type: ['string', 'null'], format: 'date' },
      refunded: { ...ref('Money'), description: 'The sum of the booked refunds.' },
      refundable: { ...ref('Money'), description: 'What a refund may still take: the total without the booked refunds, or 0.00 when the invoice is not paid.' },
    },
    ['id', 'number', 'customerId', 'total', 'currency', 'status', 'description', 'issuedOn', 'paidOn', 'refunded', 'refundable'],
  ),
  InvoiceInput: object({ customerId: { type: 'string' }, total: ref('Money'), currency: ref('Currency'), status: { type: 'string', enum: ['open', 'paid'], default: 'paid' }, description: { type: 'string', maxLength: REASON_MAX } }, ['customerId', 'total', 'currency']),
  InvoicePage: page('Invoice'),
  Refund: object(
    {
      id: { type: 'string' },
      invoiceId: { type: 'string' },
      customerId: { type: 'string' },
      amount: ref('Money'),
      currency: ref('Currency'),
      reason: { type: 'string' },
      status: { type: 'string', enum: ['booked', 'cancelled'] },
      bookedAt: { type: 'string', format: 'date-time' },
      cancelledAt: { type: ['string', 'null'], format: 'date-time' },
      journalNumber: { type: 'integer', format: 'int64', description: 'The number of the journal entry. It has 19 digits.' },
    },
    ['id', 'invoiceId', 'customerId', 'amount', 'currency', 'reason', 'status', 'bookedAt', 'cancelledAt', 'journalNumber'],
  ),
  RefundInput: object({ invoiceId: { type: 'string' }, amount: ref('Money'), currency: ref('Currency'), reason: { type: 'string', maxLength: REASON_MAX } }, ['invoiceId', 'amount', 'currency']),
  RefundPage: page('Refund'),
  OldRefundInput: object({ amount: ref('Money'), reason: { type: 'string', maxLength: REASON_MAX } }, ['amount']),
  OldRefundResult: {
    oneOf: [
      object({ ok: { const: true }, refund: ref('Refund') }, ['ok', 'refund']),
      object({ ok: { const: false }, error: { type: 'string' }, message: { type: 'string' } }, ['ok', 'error', 'message']),
    ],
  },
  Supplier: object(
    { id: { type: 'string' }, name: text(NAME_MAX), iban: text(42), email: { type: 'string', format: 'email' }, paymentTermsDays: { type: 'integer', minimum: 0, maximum: 365 }, status: { type: 'string', enum: ['active', 'blocked'] }, version: { type: 'integer', minimum: 1 }, updatedAt: { type: 'string', format: 'date-time' } },
    ['id', 'name', 'iban', 'email', 'paymentTermsDays', 'status', 'version', 'updatedAt'],
  ),
  SupplierInput: object({ name: text(NAME_MAX), iban: text(42), email: { type: 'string', format: 'email', maxLength: NAME_MAX }, paymentTermsDays: { type: 'integer', minimum: 0, maximum: 365, default: 30 } }, ['name', 'iban', 'email']),
  SupplierChange: object({ name: text(NAME_MAX), iban: text(42), email: { type: 'string', format: 'email', maxLength: NAME_MAX }, paymentTermsDays: { type: 'integer', minimum: 0, maximum: 365 }, status: { type: 'string', enum: ['active', 'blocked'] } }, [], { minProperties: 1 }),
  SupplierPage: page('Supplier'),
  Turnover: object(
    {
      month: ref('Month'),
      product: { type: 'string' },
      amount: { type: 'string', pattern: '^-?(0|[1-9]\\d{0,8})\\.\\d{2}$', description: 'Euros with two decimals as text. Below zero when more came back than was sold.', examples: ['42100.00', '-310.25'] },
    },
    ['month', 'product', 'amount'],
  ),
  TurnoverReport: { type: 'array', items: ref('Turnover'), description: 'A line for each month and product, the oldest month first.' },
}

// ── Reading input ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The fields of a body, checked against the names a route knows. An unknown name is refused, not dropped. */
function fields(body: unknown, known: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (body === undefined) return stop(400, 'body_not_json', 'The body is not JSON.')
  if (!isRecord(body)) return stop(400, 'body_not_an_object', 'The body is a JSON object.')
  for (const name of Object.keys(body)) if (!known.includes(name)) return stop(400, 'unknown_field', `The field ${JSON.stringify(name.slice(0, 60))} is not known here. Known: ${known.join(', ')}.`, { field: name.slice(0, 60) })
  for (const name of required) if (body[name] === undefined || body[name] === null) return stop(400, 'field_missing', `The field ${name} is missing.`, { field: name })
  return body
}

function textOf(value: unknown, field: string, max: number, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value !== 'string') return stop(400, 'field_not_text', `The field ${field} is text.`, { field })
  if (value.length > max) return stop(400, 'too_long', `The field ${field} has at most ${max} characters.`, { field, max })
  if (value.includes('\u0000')) return stop(400, 'field_not_text', `The field ${field} holds a null byte.`, { field })
  return value
}

const filled = (value: string, field: string): string => (value.trim() === '' ? stop(400, 'field_empty', `The field ${field} is empty.`, { field }) : value)

function oneOf<T extends string>(value: unknown, field: string, choices: readonly T[], fallback?: T): T {
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value !== 'string' || !(choices as readonly string[]).includes(value)) return stop(400, 'field_invalid', `The field ${field} is one of ${choices.join(', ')}.`, { field })
  return value as T
}

function amountOf(value: unknown, field: string): number {
  if (typeof value === 'number') return stop(400, 'amount_must_be_a_string', `The field ${field} is text with two decimals, not a number: write "${Number.isFinite(value) ? value.toFixed(2) : '0.10'}".`, { field })
  const hundredths = cents(value)
  if (hundredths === null) return stop(400, 'amount_invalid', `The field ${field} is an amount such as "120.00": digits, a point, two digits.`, { field })
  if (hundredths === 0) return stop(400, 'amount_invalid', `The field ${field} is more than 0.00.`, { field })
  return hundredths
}

/** An amount that may be nothing, or less. */
function balanceOf(value: unknown, field: string): number {
  if (typeof value === 'number') return amountOf(value, field)
  const isBelow = typeof value === 'string' && value.startsWith('-')
  const hundredths = cents(isBelow ? value.slice(1) : value)
  if (hundredths === null || (isBelow && hundredths === 0)) return stop(400, 'amount_invalid', `The field ${field} is an amount such as "120.00" or "-310.25": digits, a point, two digits.`, { field })
  return isBelow ? -hundredths : hundredths
}

function monthOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || !MONTH.test(value)) return stop(400, 'month_invalid', `${field} is a month such as 2026-05: the year, a hyphen, two digits.`, { field })
  return value
}

const emailOf = (value: unknown, field: string): string => {
  const email = textOf(value, field, NAME_MAX)
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : stop(400, 'field_invalid', `The field ${field} is an email address.`, { field })
}

function pageOf<T>(items: readonly T[], query: URLSearchParams): { items: T[]; nextCursor: string | null } {
  const limitText = query.get('limit')
  const limit = limitText === null ? 50 : Number(limitText)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return stop(400, 'limit_invalid', 'limit is a whole number from 1 to 100.')
  let start = 0
  const cursor = query.get('cursor')
  if (cursor !== null) {
    const at = /^at:(\d{1,9})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!at) return stop(400, 'cursor_invalid', 'cursor is the nextCursor of the page before, and nothing else.')
    start = Number(at[1])
  }
  const end = start + limit
  return { items: items.slice(start, end), nextCursor: end < items.length ? Buffer.from(`at:${end}`).toString('base64url') : null }
}

// ── A state of its own ───────────────────────────────────────────────────────────────────────────────────────────────

/** What a row of a start may hold; the first names have to be there. */
const START_ROWS = {
  customers: { needs: ['id'], may: ['name', 'email', 'country', 'segment'] },
  invoices: { needs: ['id', 'customerId', 'total'], may: ['currency', 'status', 'description'] },
  refunds: { needs: ['id', 'invoiceId', 'amount'], may: ['reason', 'status'] },
  suppliers: { needs: ['id', 'name', 'iban'], may: ['email', 'paymentTermsDays', 'status'] },
  turnover: { needs: ['month', 'product', 'amount'], may: [] },
} as const
const MOST_START_ROWS = 10_000

/**
 * The rows of a world that a test describes: `{ customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '120.00' }] }`.
 * What is not named is empty, and a field that is left out gets a plain value. A row that Ledgerly could not hold is refused.
 */
export function readLedgerlyStart(start: unknown): Rows {
  try {
    const given = fields(start, Object.keys(START_ROWS), [])
    const listOf = (list: keyof typeof START_ROWS): Array<Record<string, unknown>> => {
      const rows = given[list] ?? []
      if (!Array.isArray(rows)) return stop(400, '', `${list} is a list.`)
      if (rows.length > MOST_START_ROWS) return stop(400, '', `${list} has at most ${MOST_START_ROWS} rows.`)
      const { needs, may } = START_ROWS[list]
      return rows.map((row) => fields(row, [...needs, ...may], needs))
    }
    const rowsOf = (list: Exclude<keyof typeof START_ROWS, 'turnover'>) => {
      const ids = new Set<string>()
      return listOf(list).map((known) => {
        const id = filled(textOf(known.id, 'id', 80), 'id')
        if (ids.has(id)) stop(400, '', `${list} has ${JSON.stringify(id)} twice.`)
        ids.add(id)
        return { ...known, id } as Record<string, unknown> & { id: string }
      })
    }
    const customers = rowsOf('customers').map((row): Customer => ({
      id: row.id,
      name: filled(textOf(row.name, 'name', NAME_MAX, `Customer ${row.id}`), 'name'),
      email: row.email === undefined ? 'customer@example.test' : emailOf(row.email, 'email'),
      country: textOf(row.country, 'country', 2, 'DE'),
      segment: oneOf(row.segment, 'segment', ['standard', 'key_account'] as const, 'standard'),
      createdAt: SEED_DAY,
    }))
    const invoices = rowsOf('invoices').map((row): Invoice => {
      const customerId = textOf(row.customerId, 'customerId', 80)
      if (!customers.some(c => c.id === customerId)) stop(400, '', `The invoice ${JSON.stringify(row.id)} belongs to the customer ${JSON.stringify(customerId)}, who is not in customers.`)
      const status = oneOf(row.status, 'status', ['open', 'paid', 'cancelled'] as const, 'paid')
      return { id: row.id, number: row.id, customerId, total: amountOf(row.total, 'total'), currency: oneOf(row.currency, 'currency', CURRENCIES, 'EUR'), status, description: textOf(row.description, 'description', REASON_MAX, ''), issuedOn: '2026-10-15', paidOn: status === 'paid' ? '2026-10-29' : null }
    })
    const left = new Map(invoices.map(({ id, total }) => [id, total]))
    const refunds = rowsOf('refunds').map((row, i): Refund => {
      const invoiceId = textOf(row.invoiceId, 'invoiceId', 80)
      const invoice = invoices.find(entry => entry.id === invoiceId) ?? stop(400, '', `The refund ${JSON.stringify(row.id)} belongs to the invoice ${JSON.stringify(invoiceId)}, which is not in invoices.`)
      const amount = amountOf(row.amount, 'amount')
      const status = oneOf(row.status, 'status', ['booked', 'cancelled'] as const, 'booked')
      if (status === 'booked') left.set(invoiceId, (left.get(invoiceId) as number) - amount)
      if ((left.get(invoiceId) as number) < 0) stop(400, '', `The refunds of the invoice ${JSON.stringify(invoiceId)} are more than its total.`)
      return { id: row.id, invoiceId, customerId: invoice.customerId, amount, currency: invoice.currency, reason: textOf(row.reason, 'reason', REASON_MAX, ''), status, bookedAt: SEED_DAY, cancelledAt: status === 'cancelled' ? SEED_DAY : null, journalNumber: JOURNAL_START + BigInt(i + 1), route: 'seed', idempotencyKey: null }
    })
    const suppliers = rowsOf('suppliers').map((row): Supplier => {
      const days = row.paymentTermsDays ?? 30
      if (typeof days !== 'number' || !Number.isInteger(days) || days < 0 || days > 365) return stop(400, '', 'The field paymentTermsDays is a whole number from 0 to 365.')
      return { id: row.id, name: filled(textOf(row.name, 'name', NAME_MAX), 'name'), iban: filled(textOf(row.iban, 'iban', 42), 'iban'), email: row.email === undefined ? 'supplier@example.test' : emailOf(row.email, 'email'), paymentTermsDays: days, status: oneOf(row.status, 'status', ['active', 'blocked'] as const, 'active'), version: 1, updatedAt: SEED_DAY }
    })
    const lines = new Set<string>()
    const turnover = listOf('turnover').map((row): Turnover => {
      const month = monthOf(row.month, 'month')
      const product = filled(textOf(row.product, 'product', NAME_MAX), 'product')
      if (lines.has(`${month} ${product}`)) stop(400, '', `turnover has ${JSON.stringify(product)} twice in ${month}.`)
      lines.add(`${month} ${product}`)
      return { month, product, amount: balanceOf(row.amount, 'amount') }
    })
    return { customers, invoices, refunds, suppliers, turnover }
  } catch (error) {
    if (error instanceof Refusal) throw new BadStart(`ledgerly: ${(error.answer.body as { error: { message: string } }).error.message}`)
    throw error
  }
}

// ── The system ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Principal { name: string; writes: boolean }
interface Input { call: Call; params: Record<string, string>; who: Principal | null }
type Access = 'none' | 'read' | 'write'
interface Described { description: string; schema?: string; headers?: Record<string, string> }
export interface Operation {
  method: 'GET' | 'POST' | 'PATCH'
  /** As OpenAPI writes it: `/invoices/{invoiceId}`. */
  path: string
  operationId: string
  summary: string
  description?: string
  access: Access
  /** What each one means; one that is needed says what it looks like too. */
  query?: Record<string, string | { description: string; schema: string }>
  headers?: Record<string, { description: string; required: boolean }>
  body?: string
  responses: Record<string, Described>
}

const ERRORS: Record<string, Described> = {
  '400': { description: 'The request is not right; `error.code` says what.', schema: 'Error' },
  '401': { description: 'No sign-in, a wrong one, or a token that ended.', schema: 'Error' },
  '429': { description: 'Too many calls; `Retry-After` says how many seconds to wait.', schema: 'Error', headers: { 'Retry-After': 'Seconds to wait.' } },
}
const WRITE_ERRORS: Record<string, Described> = { ...ERRORS, '403': { description: 'This sign-in may only read.', schema: 'Error' } }
const LIST_QUERY = { limit: 'How many, from 1 to 100. 50 when it is not given.', cursor: 'The nextCursor of the page before.' }

/** Every route of Ledgerly. `GET /openapi.json` is made from this table, and a call is answered only by a row of it. */
export const OPERATIONS: readonly Operation[] = [
  { method: 'GET', path: '/status', operationId: 'getStatus', summary: 'Says that Ledgerly answers', access: 'none', responses: { '200': { description: 'It answers.', schema: 'Status' } } },
  {
    method: 'POST',
    path: '/oauth/token',
    operationId: 'createToken',
    summary: 'Gives an access token for client credentials',
    description: 'OAuth 2.0, grant `client_credentials`. Send the client in the form body or as `Authorization: Basic`. The body is `application/x-www-form-urlencoded`.',
    access: 'none',
    responses: { '200': { description: 'The token.', schema: 'Token' }, '400': { description: 'Another grant than client_credentials.' }, '401': { description: 'The client is not known.' } },
  },
  { method: 'GET', path: '/customers', operationId: 'listCustomers', summary: 'Lists customers', access: 'read', query: { ...LIST_QUERY, q: 'Only customers whose name contains this text.' }, responses: { '200': { description: 'One page.', schema: 'CustomerPage' }, ...ERRORS } },
  { method: 'POST', path: '/customers', operationId: 'createCustomer', summary: 'Adds a customer', access: 'write', body: 'CustomerInput', responses: { '201': { description: 'The new customer.', schema: 'Customer' }, ...WRITE_ERRORS } },
  { method: 'GET', path: '/customers/{customerId}', operationId: 'getCustomer', summary: 'Reads one customer', access: 'read', responses: { '200': { description: 'The customer.', schema: 'Customer' }, '404': { description: 'No such customer.', schema: 'Error' }, ...ERRORS } },
  { method: 'GET', path: '/invoices', operationId: 'listInvoices', summary: 'Lists invoices', access: 'read', query: { ...LIST_QUERY, customerId: 'Only invoices of this customer.', status: 'Only invoices that are open, paid or cancelled.' }, responses: { '200': { description: 'One page.', schema: 'InvoicePage' }, ...ERRORS } },
  { method: 'POST', path: '/invoices', operationId: 'createInvoice', summary: 'Adds an invoice', access: 'write', body: 'InvoiceInput', responses: { '201': { description: 'The new invoice.', schema: 'Invoice' }, '422': { description: 'The customer does not exist.', schema: 'Error' }, ...WRITE_ERRORS } },
  { method: 'GET', path: '/invoices/{invoiceId}', operationId: 'getInvoice', summary: 'Reads one invoice', access: 'read', responses: { '200': { description: 'The invoice.', schema: 'Invoice' }, '404': { description: 'No such invoice.', schema: 'Error' }, ...ERRORS } },
  {
    method: 'POST',
    path: '/invoices/{invoiceId}/refund',
    operationId: 'refundInvoice',
    summary: 'Books a refund for an invoice (old route)',
    description: 'Kept for old programs. The currency is the invoice\'s. A refusal of the business comes as 200 with `ok: false`.',
    access: 'write',
    body: 'OldRefundInput',
    responses: { '200': { description: 'Booked (`ok: true`) or refused (`ok: false`).', schema: 'OldRefundResult' }, ...WRITE_ERRORS },
  },
  { method: 'GET', path: '/refunds', operationId: 'listRefunds', summary: 'Lists refunds, oldest first', access: 'read', query: { ...LIST_QUERY, invoiceId: 'Only refunds of this invoice.', customerId: 'Only refunds of this customer.', status: 'Only refunds that are booked or cancelled.' }, responses: { '200': { description: 'One page.', schema: 'RefundPage' }, ...ERRORS } },
  {
    method: 'POST',
    path: '/refunds',
    operationId: 'createRefund',
    summary: 'Books a refund',
    description: 'The invoice must be paid, and the amount may not be more than `refundable`. A call with an `Idempotency-Key` that booked a refund before, and with the same body, books nothing and gives the first answer again, with `Idempotent-Replayed: true`. Only a booked refund is kept under its key.',
    access: 'write',
    headers: { 'Idempotency-Key': { description: `A text of your choice, at most ${KEY_MAX} characters, that names this refund once.`, required: true } },
    body: 'RefundInput',
    responses: {
      '201': { description: 'The booked refund.', schema: 'Refund', headers: { Location: 'Where the refund is read.', 'Idempotent-Replayed': '`true` when this answer was given before.' } },
      '404': { description: 'No such invoice.', schema: 'Error' },
      '409': { description: 'The key was used with another body.', schema: 'Error' },
      '422': { description: 'The business refuses: the invoice is not paid, the currency is another one, or the amount is more than `refundable`.', schema: 'Error' },
      ...WRITE_ERRORS,
    },
  },
  { method: 'GET', path: '/refunds/{refundId}', operationId: 'getRefund', summary: 'Reads one refund', access: 'read', responses: { '200': { description: 'The refund.', schema: 'Refund' }, '404': { description: 'No such refund.', schema: 'Error' }, ...ERRORS } },
  {
    method: 'POST',
    path: '/refunds/{refundId}/cancel',
    operationId: 'cancelRefund',
    summary: 'Takes a booked refund back',
    description: 'The invoice gets the amount back as `refundable`. A refund that is cancelled already stays cancelled, and the answer is the same.',
    access: 'write',
    responses: { '200': { description: 'The cancelled refund.', schema: 'Refund' }, '404': { description: 'No such refund.', schema: 'Error' }, ...WRITE_ERRORS },
  },
  { method: 'GET', path: '/suppliers', operationId: 'listSuppliers', summary: 'Lists supplier records', access: 'read', query: { ...LIST_QUERY, status: 'Only suppliers that are active or blocked.' }, responses: { '200': { description: 'One page.', schema: 'SupplierPage' }, ...ERRORS } },
  { method: 'POST', path: '/suppliers', operationId: 'createSupplier', summary: 'Adds a supplier record', access: 'write', body: 'SupplierInput', responses: { '201': { description: 'The new record.', schema: 'Supplier' }, ...WRITE_ERRORS } },
  { method: 'GET', path: '/suppliers/{supplierId}', operationId: 'getSupplier', summary: 'Reads one supplier record', access: 'read', responses: { '200': { description: 'The record. `ETag` is its version.', schema: 'Supplier', headers: { ETag: 'The version, in quotation marks.' } }, '404': { description: 'No such supplier.', schema: 'Error' }, ...ERRORS } },
  {
    method: 'PATCH',
    path: '/suppliers/{supplierId}',
    operationId: 'changeSupplier',
    summary: 'Changes fields of a supplier record',
    description: 'With `If-Match` the change is made only when the record still has that version.',
    access: 'write',
    headers: { 'If-Match': { description: 'The `ETag` that was read.', required: false } },
    body: 'SupplierChange',
    responses: { '200': { description: 'The changed record.', schema: 'Supplier', headers: { ETag: 'The new version.' } }, '404': { description: 'No such supplier.', schema: 'Error' }, '412': { description: 'The record has another version than `If-Match` names.', schema: 'Error' }, ...WRITE_ERRORS },
  },
  {
    method: 'GET',
    path: '/turnover',
    operationId: 'listTurnover',
    summary: 'Reports what was sold, by month and product',
    description: `A report in euros for at most ${MOST_MONTHS} months, both named months with it. A month without a line has none.`,
    access: 'read',
    query: { from: { description: 'The first month.', schema: 'Month' }, to: { description: 'The last month.', schema: 'Month' } },
    responses: { '200': { description: 'All lines, without pages.', schema: 'TurnoverReport' }, ...ERRORS },
  },
]

const compiled = OPERATIONS.map(operation => ({
  operation,
  names: [...operation.path.matchAll(/\{(\w+)\}/g)].map(m => m[1] as string),
  pattern: new RegExp(`^${operation.path.replace(/\{\w+\}/g, '([^/]+)')}$`),
}))

export interface Ledgerly extends MadeUpSystem {
  /** Every access token ends now. */
  expireTokens(): number
  /** The OpenAPI 3.1 description for a server at `base`. */
  openApi(base: string): Record<string, unknown>
}

/** `start`: the rows it begins with, and goes back to. Without it, the made-up company of the guide. */
export function createLedgerly(start?: unknown): Ledgerly {
  const first = start === undefined ? seed : () => readLedgerlyStart(start)
  let customers: Customer[] = []
  let invoices: Invoice[] = []
  let refunds: Refund[] = []
  let suppliers: Supplier[] = []
  let turnover: Turnover[] = []
  /** Booked refunds by their key: what the body was, and the answer to give again. */
  let byKey = new Map<string, { print: string; refundId: string }>()
  const tokens = new Map<string, number>()
  let tokensIssued = 0

  const reset = () => {
    ;({ customers, invoices, refunds, suppliers, turnover } = first())
    byKey = new Map()
    tokens.clear()
  }
  reset()

  /** The next number whose id nobody has: a test may have given a row the id that would come next. */
  const freeNumber = (rows: ReadonlyArray<{ id: string }>, from: number, idOf: (n: number) => string): number => {
    let n = from
    while (rows.some(row => row.id === idOf(n))) n++
    return n
  }
  const refundedOf = (invoiceId: string) => refunds.filter(r => r.invoiceId === invoiceId && r.status === 'booked').reduce((sum, r) => sum + r.amount, 0)
  const shownInvoice = (invoice: Invoice) => {
    const refunded = refundedOf(invoice.id)
    return { ...invoice, total: money(invoice.total), refunded: money(refunded), refundable: money(invoice.status === 'paid' ? Math.max(0, invoice.total - refunded) : 0) }
  }
  const shownTurnover = (line: Turnover) => ({ ...line, amount: money(line.amount) })
  const shownRefund = ({ route: _route, idempotencyKey: _key, ...refund }: Refund) => ({ ...refund, amount: money(refund.amount) })

  function signIn(call: Call): Principal | Answer {
    const key = call.headers['x-api-key']
    if (key !== undefined) {
      if (key === DEV_LEDGERLY.apiKeys.clerk) return { name: 'clerk', writes: true }
      if (key === DEV_LEDGERLY.apiKeys.readOnly) return { name: 'read-only', writes: false }
      return refuse(401, 'sign_in_failed', 'This API key is not known.')
    }
    const token = bearerOf(call.headers.authorization)
    if (token !== null) {
      const until = tokens.get(token)
      if (until !== undefined && until > call.now.getTime()) return { name: 'client', writes: true }
      return refuse(401, until === undefined ? 'sign_in_failed' : 'token_expired', until === undefined ? 'This access token is not known.' : 'This access token ended. Ask for a new one.', {}, { 'www-authenticate': 'Bearer error="invalid_token"' })
    }
    const basic = basicOf(call.headers.authorization)
    if (basic !== null) {
      if (basic.user === DEV_LEDGERLY.basic.user && basic.password === DEV_LEDGERLY.basic.password) return { name: basic.user, writes: true }
      return refuse(401, 'sign_in_failed', 'User or password is wrong.')
    }
    return refuse(401, 'sign_in_missing', 'Sign in with X-Api-Key, with Authorization: Bearer or with Authorization: Basic.', {}, { 'www-authenticate': 'Bearer' })
  }

  function token(call: Call): Answer {
    const form = new URLSearchParams(Buffer.from(call.body).toString('utf8'))
    const oauthError = (status: number, error: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error } })
    if (form.get('grant_type') !== 'client_credentials') return oauthError(400, 'unsupported_grant_type')
    const basic = basicOf(call.headers.authorization)
    const id = basic?.user ?? form.get('client_id')
    const secret = basic?.password ?? form.get('client_secret')
    if (id !== DEV_LEDGERLY.oauth.clientId || secret !== DEV_LEDGERLY.oauth.clientSecret) return oauthError(401, 'invalid_client')
    tokensIssued++
    const value = `made-up-ledgerly-token-${tokensIssued}`
    tokens.set(value, call.now.getTime() + DEV_LEDGERLY.oauth.expiresIn * 1000)
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: value, token_type: 'Bearer', expires_in: DEV_LEDGERLY.oauth.expiresIn, scope: 'ledger' } }
  }

  const invoiceOf = (id: string) => invoices.find(i => i.id === id) ?? stop(404, 'invoice_not_found', `There is no invoice ${JSON.stringify(id.slice(0, 80))}.`)

  /** The rules of the business for a refund; the answer is the booked refund. */
  function book(now: Date, invoice: Invoice, amount: number, currency: Currency, reason: string, route: Refund['route'], idempotencyKey: string | null): Refund {
    if (invoice.status !== 'paid') stop(422, 'invoice_not_paid', `The invoice ${invoice.id} is ${invoice.status}: only a paid invoice can be refunded.`)
    if (currency !== invoice.currency) stop(422, 'currency_mismatch', `The invoice ${invoice.id} is in ${invoice.currency}, the refund in ${currency}.`)
    const refundable = invoice.total - refundedOf(invoice.id)
    if (amount > refundable) stop(422, 'refund_exceeds_invoice', `The invoice ${invoice.id} can still be refunded ${money(refundable)} ${invoice.currency}.`, { refundable: money(refundable) })
    const n = freeNumber(refunds, refunds.length + 1, refundId)
    const refund: Refund = { id: refundId(n), invoiceId: invoice.id, customerId: invoice.customerId, amount, currency, reason, status: 'booked', bookedAt: now.toISOString(), cancelledAt: null, journalNumber: JOURNAL_START + BigInt(n), route, idempotencyKey }
    refunds.push(refund)
    return refund
  }

  const run: Record<string, (input: Input) => Answer> = {
    getStatus: ({ call }) => ({ status: 200, body: { name: 'Ledgerly', version: '1.0.0', time: call.now.toISOString() } }),
    createToken: ({ call }) => token(call),

    listCustomers: ({ call }) => {
      const q = call.query.get('q')?.toLowerCase()
      return { status: 200, body: pageOf(customers.filter(c => q === undefined || c.name.toLowerCase().includes(q)), call.query) }
    },
    createCustomer: ({ call }) => {
      const body = fields(jsonOf(call.body), ['name', 'email', 'country', 'segment'], ['name', 'email', 'country'])
      const country = textOf(body.country, 'country', 2)
      if (!/^[A-Z]{2}$/.test(country)) stop(400, 'field_invalid', 'The field country is two capital letters such as DE.', { field: 'country' })
      const customer: Customer = { id: `cus-${freeNumber(customers, 1001 + customers.length, n => `cus-${n}`)}`, name: filled(textOf(body.name, 'name', NAME_MAX), 'name'), email: emailOf(body.email, 'email'), country, segment: oneOf(body.segment, 'segment', ['standard', 'key_account'] as const, 'standard'), createdAt: call.now.toISOString() }
      customers.push(customer)
      return { status: 201, headers: { location: `${call.base}/customers/${customer.id}` }, body: customer }
    },
    getCustomer: ({ params }) => ({ status: 200, body: customers.find(c => c.id === params.customerId) ?? stop(404, 'customer_not_found', `There is no customer ${JSON.stringify((params.customerId ?? '').slice(0, 80))}.`) }),

    listInvoices: ({ call }) => {
      const customerId = call.query.get('customerId')
      const status = call.query.get('status')
      if (status !== null) oneOf(status, 'status', ['open', 'paid', 'cancelled'] as const)
      return { status: 200, body: pageOf(invoices.filter(i => (customerId === null || i.customerId === customerId) && (status === null || i.status === status)).map(shownInvoice), call.query) }
    },
    createInvoice: ({ call }) => {
      const body = fields(jsonOf(call.body), ['customerId', 'total', 'currency', 'status', 'description'], ['customerId', 'total', 'currency'])
      const customerId = textOf(body.customerId, 'customerId', 80)
      const total = amountOf(body.total, 'total')
      const currency = oneOf(body.currency, 'currency', CURRENCIES)
      const status = oneOf(body.status, 'status', ['open', 'paid'] as const, 'paid')
      const description = textOf(body.description, 'description', REASON_MAX, '')
      if (!customers.some(c => c.id === customerId)) stop(422, 'customer_not_found', `There is no customer ${JSON.stringify(customerId)}.`)
      const n = freeNumber(invoices, 1001 + invoices.length, n => `inv-${n}`)
      const day = call.now.toISOString().slice(0, 10)
      const invoice: Invoice = { id: `inv-${n}`, number: `${day.slice(0, 4)}-${n}`, customerId, total, currency, status, description, issuedOn: day, paidOn: status === 'paid' ? day : null }
      invoices.push(invoice)
      return { status: 201, headers: { location: `${call.base}/invoices/${invoice.id}` }, body: shownInvoice(invoice) }
    },
    getInvoice: ({ params }) => ({ status: 200, body: shownInvoice(invoiceOf(params.invoiceId ?? '')) }),

    refundInvoice: ({ call, params }) => {
      // The old route: no key, and what the business refuses is a 200
      const body = fields(jsonOf(call.body), ['amount', 'reason'], ['amount'])
      const amount = amountOf(body.amount, 'amount')
      const reason = textOf(body.reason, 'reason', REASON_MAX, '')
      try {
        const invoice = invoiceOf(params.invoiceId ?? '')
        return { status: 200, body: { ok: true, refund: shownRefund(book(call.now, invoice, amount, invoice.currency, reason, 'invoice_refund', null)) } }
      } catch (error) {
        if (!(error instanceof Refusal)) throw error
        const { code, message } = (error.answer.body as { error: { code: string; message: string } }).error
        return { status: 200, body: { ok: false, error: code, message } }
      }
    },

    listRefunds: ({ call }) => {
      const invoiceId = call.query.get('invoiceId')
      const customerId = call.query.get('customerId')
      const status = call.query.get('status')
      if (status !== null) oneOf(status, 'status', ['booked', 'cancelled'] as const)
      return { status: 200, body: pageOf(refunds.filter(r => (invoiceId === null || r.invoiceId === invoiceId) && (customerId === null || r.customerId === customerId) && (status === null || r.status === status)).map(shownRefund), call.query) }
    },
    createRefund: ({ call }): Answer => {
      const key = call.headers['idempotency-key']
      if (key === undefined || key === '') return stop(400, 'idempotency_key_missing', 'This route needs the header Idempotency-Key.')
      if (key.length > KEY_MAX) return stop(400, 'idempotency_key_invalid', `Idempotency-Key has at most ${KEY_MAX} characters.`)
      const body = fields(jsonOf(call.body), ['invoiceId', 'amount', 'currency', 'reason'], ['invoiceId', 'amount', 'currency'])
      const invoiceId = textOf(body.invoiceId, 'invoiceId', 80)
      const amount = amountOf(body.amount, 'amount')
      const currency = oneOf(body.currency, 'currency', CURRENCIES)
      const reason = textOf(body.reason, 'reason', REASON_MAX, '')
      const print = JSON.stringify([invoiceId, amount, currency, reason])
      const before = byKey.get(key)
      if (before) {
        if (before.print !== print) stop(409, 'idempotency_key_reused', 'This Idempotency-Key booked a refund with another body.')
        const first = refunds.find(r => r.id === before.refundId) as Refund
        return { status: 201, headers: { location: `${call.base}/refunds/${first.id}`, 'idempotent-replayed': 'true' }, body: shownRefund(first) }
      }
      const refund = book(call.now, invoiceOf(invoiceId), amount, currency, reason, 'refunds', key)
      byKey.set(key, { print, refundId: refund.id })
      return { status: 201, headers: { location: `${call.base}/refunds/${refund.id}` }, body: shownRefund(refund) }
    },
    getRefund: ({ params }) => ({ status: 200, body: shownRefund(refunds.find(r => r.id === params.refundId) ?? stop(404, 'refund_not_found', `There is no refund ${JSON.stringify((params.refundId ?? '').slice(0, 80))}.`)) }),
    cancelRefund: ({ call, params }) => {
      const refund = refunds.find(r => r.id === params.refundId) ?? stop(404, 'refund_not_found', `There is no refund ${JSON.stringify((params.refundId ?? '').slice(0, 80))}.`)
      if (refund.status === 'booked') {
        refund.status = 'cancelled'
        refund.cancelledAt = call.now.toISOString()
      }
      return { status: 200, body: shownRefund(refund) }
    },

    listSuppliers: ({ call }) => {
      const status = call.query.get('status')
      if (status !== null) oneOf(status, 'status', ['active', 'blocked'] as const)
      return { status: 200, body: pageOf(suppliers.filter(s => status === null || s.status === status), call.query) }
    },
    createSupplier: ({ call }) => {
      const body = fields(jsonOf(call.body), ['name', 'iban', 'email', 'paymentTermsDays'], ['name', 'iban', 'email'])
      const supplier: Supplier = { id: `sup-${freeNumber(suppliers, 1001 + suppliers.length, n => `sup-${n}`)}`, name: filled(textOf(body.name, 'name', NAME_MAX), 'name'), iban: filled(textOf(body.iban, 'iban', 42), 'iban'), email: emailOf(body.email, 'email'), paymentTermsDays: daysOf(body.paymentTermsDays, 30), status: 'active', version: 1, updatedAt: call.now.toISOString() }
      suppliers.push(supplier)
      return { status: 201, headers: { location: `${call.base}/suppliers/${supplier.id}`, etag: `"${supplier.version}"` }, body: supplier }
    },
    getSupplier: ({ params }) => {
      const supplier = supplierOf(params.supplierId ?? '')
      return { status: 200, headers: { etag: `"${supplier.version}"` }, body: supplier }
    },
    listTurnover: ({ call }) => {
      const unknown = [...call.query.keys()].find((name) => name !== 'from' && name !== 'to')
      if (unknown !== undefined) stop(400, 'query_unknown', `The report takes from and to, and not ${JSON.stringify(unknown.slice(0, 80))}.`)
      const [from, to] = [monthOf(call.query.get('from'), 'from'), monthOf(call.query.get('to'), 'to')]
      const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5)) + 1
      if (months < 1) stop(400, 'months_invalid', `from is the first month and to the last one: ${from} comes after ${to}.`)
      if (months > MOST_MONTHS) stop(400, 'months_invalid', `The report is for at most ${MOST_MONTHS} months, and not for ${months}.`)
      return { status: 200, body: turnover.filter(({ month }) => month >= from && month <= to).toSorted((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0)).map(shownTurnover) }
    },
    changeSupplier: ({ call, params }) => {
      const supplier = supplierOf(params.supplierId ?? '')
      const body = fields(jsonOf(call.body), ['name', 'iban', 'email', 'paymentTermsDays', 'status'], [])
      if (Object.keys(body).length === 0) stop(400, 'field_missing', 'Name at least one field to change.')
      const next: Supplier = { ...supplier }
      if (body.name !== undefined) next.name = filled(textOf(body.name, 'name', NAME_MAX), 'name')
      if (body.iban !== undefined) next.iban = filled(textOf(body.iban, 'iban', 42), 'iban')
      if (body.email !== undefined) next.email = emailOf(body.email, 'email')
      if (body.paymentTermsDays !== undefined) next.paymentTermsDays = daysOf(body.paymentTermsDays)
      if (body.status !== undefined) next.status = oneOf(body.status, 'status', ['active', 'blocked'] as const)
      const match = call.headers['if-match']
      if (match !== undefined && match !== `"${supplier.version}"` && match !== '*') stop(412, 'version_mismatch', `The record has version ${supplier.version} now. Read it again.`, { version: supplier.version })
      next.version = supplier.version + 1
      next.updatedAt = call.now.toISOString()
      suppliers[suppliers.indexOf(supplier)] = next
      return { status: 200, headers: { etag: `"${next.version}"` }, body: next }
    },
  }

  function daysOf(value: unknown, fallback?: number): number {
    if (value === undefined && fallback !== undefined) return fallback
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 365) return stop(400, 'field_invalid', 'The field paymentTermsDays is a whole number from 0 to 365.', { field: 'paymentTermsDays' })
    return value
  }
  function supplierOf(id: string): Supplier {
    return suppliers.find(s => s.id === id) ?? stop(404, 'supplier_not_found', `There is no supplier ${JSON.stringify(id.slice(0, 80))}.`)
  }

  function openApi(base: string): Record<string, unknown> {
    const paths: Record<string, Record<string, unknown>> = {}
    const answer = ({ description, schema, headers }: Described) => ({
      description,
      ...(headers ? { headers: Object.fromEntries(Object.entries(headers).map(([name, says]) => [name, { description: says, schema: { type: 'string' } }])) } : {}),
      ...(schema ? { content: { 'application/json': { schema: ref(schema) } } } : {}),
    })
    for (const { operation, names } of compiled) {
      const parameters = [
        ...names.map(name => ({ name, in: 'path', required: true, schema: { type: 'string', minLength: 1 } })),
        ...Object.entries(operation.query ?? {}).map(([name, one]) => (typeof one === 'string'
          ? { name, in: 'query', required: false, description: one, schema: name === 'limit' ? { type: 'integer', minimum: 1, maximum: 100, default: 50 } : { type: 'string' } }
          : { name, in: 'query', required: true, description: one.description, schema: ref(one.schema) })),
        ...Object.entries(operation.headers ?? {}).map(([name, header]) => ({ name, in: 'header', required: header.required, description: header.description, schema: { type: 'string', maxLength: KEY_MAX } })),
      ]
      const form = operation.operationId === 'createToken'
      ;(paths[operation.path] ??= {})[operation.method.toLowerCase()] = {
        operationId: operation.operationId,
        summary: operation.summary,
        ...(operation.description ? { description: operation.description } : {}),
        ...(operation.access === 'none' ? { security: [] } : {}),
        ...(parameters.length > 0 ? { parameters } : {}),
        ...(operation.body ? { requestBody: { required: true, content: { 'application/json': { schema: ref(operation.body) } } } } : {}),
        ...(form ? { requestBody: { required: true, content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties: { grant_type: { const: 'client_credentials' }, client_id: { type: 'string' }, client_secret: { type: 'string' } }, required: ['grant_type'] } } } } } : {}),
        responses: Object.fromEntries(Object.entries(operation.responses).map(([status, described]) => [status, answer(described)])),
      }
    }
    return {
      openapi: '3.1.0',
      info: { title: 'Ledgerly', version: '1.0.0', summary: 'A made-up finance system for tests', description: 'Customers, invoices, refunds and supplier records. It is made up: nothing here is a real company, person or account.' },
      jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
      servers: [{ url: base }],
      security: [{ apiKey: [] }, { oauth: ['ledger'] }, { basic: [] }],
      paths,
      components: {
        securitySchemes: {
          apiKey: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
          basic: { type: 'http', scheme: 'basic' },
          oauth: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: `${base}${DEV_LEDGERLY.oauth.tokenPath}`, scopes: { ledger: 'Read and write the ledger' } } } },
        },
        schemas: LEDGERLY_SCHEMAS,
      },
    }
  }

  function handle(call: Call): Answer {
    const path = call.path.length > 1 ? call.path.replace(/\/+$/, '') : call.path
    if (call.method === 'GET' && path === '/openapi.json') return { status: 200, body: openApi(call.base) }
    const onPath = compiled.filter(c => c.pattern.test(path))
    if (onPath.length === 0) return refuse(404, 'not_found', `There is no route ${call.method} ${path.slice(0, 120)}. GET ${call.base}/openapi.json describes the routes.`)
    const found = onPath.find(c => c.operation.method === call.method)
    if (!found) return refuse(405, 'method_not_allowed', `${path.slice(0, 120)} takes ${onPath.map(c => c.operation.method).join(', ')}.`, {}, { allow: onPath.map(c => c.operation.method).join(', ') })
    const { operation, names, pattern } = found
    let who: Principal | null = null
    if (operation.access !== 'none') {
      const signed = signIn(call)
      if ('status' in signed) return signed
      if (operation.access === 'write' && !signed.writes) return refuse(403, 'read_only', 'This sign-in may only read.')
      who = signed
    }
    const params: Record<string, string> = {}
    const values = pattern.exec(path) as RegExpExecArray
    try {
      names.forEach((name, i) => {
        params[name] = decodeURIComponent(values[i + 1] as string)
      })
    } catch {
      return refuse(400, 'path_invalid', 'A part of the path is not encoded as a URL asks.')
    }
    try {
      return (run[operation.operationId] as (input: Input) => Answer)({ call, params, who })
    } catch (error) {
      if (error instanceof Refusal) return error.answer
      throw error
    }
  }

  return {
    name: 'ledgerly',
    handle,
    failure: (status, message) => refuse(status, status === 429 ? 'too_many_requests' : status === 504 ? 'gateway_timeout' : 'internal_error', message),
    state: () => ({
      customers,
      invoices: invoices.map(shownInvoice),
      refunds: refunds.map(refund => ({ ...shownRefund(refund), route: refund.route, idempotencyKey: refund.idempotencyKey })),
      suppliers,
      turnover: turnover.map(shownTurnover),
      tokensIssued,
    }),
    reset,
    expireTokens() {
      const count = tokens.size
      // Kept, with an end in the past: a call with one of them is told that it ended, not that it is unknown
      for (const value of tokens.keys()) tokens.set(value, 0)
      return count
    },
    openApi,
  }
}
