/**
 * A made-up trading company whose tables are asked in plain language (DAT-5): the package `figures` says what they mean, and here are their rows. They are the
 * same in every run. Times lie on both sides of midnight in Hamburg, some columns are empty, and names hold signs that a query could stumble over.
 */
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { clockAt, momentOf, parseDay, writeDay } from '@nexgile/agent-spec/expr'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import { exampleFiles } from '../releases/testing/index.ts'

export type FigureValue = string | number | boolean | null
export type FigureRow = Record<string, FigureValue>
export const FIGURE_TABLES = ['customer', 'product', 'order', 'order-line', 'invoice', 'complaint'] as const
export type FigureTable = (typeof FIGURE_TABLES)[number]
export type FigureRows = Record<FigureTable, FigureRow[]>

/** By which clock the database writes a time without a zone. */
export const FIGURES_ZONE = 'UTC'
/** The last orders are of the day before. */
export const FIGURES_TODAY = '2027-06-01'

export function figureMap(): AgentPackage {
  const read = readPackage(exampleFiles('figures'))
  if (!read.ok) throw new Error(read.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return read.package.model
}

/** The number after this one, below a limit. Always the same row of numbers. */
function chance(seed: number): (below: number) => number {
  let state = seed
  return (below) => { state = (state * 48_271) % 2_147_483_647; return state % below }
}
const pad = (value: number, digits: number): string => String(value).padStart(digits, '0')
const pick = <T>(all: readonly T[], at: number): T => all[at % all.length]!

const COMPANIES = ['Alder Tools', 'Birke & Sohn', "O'Neill Pumps", 'Café Zürich', 'Drehwerk Süd', '100% Dicht', 'Elbe Trading', 'Falke_Bau', 'Größe 5', 'Hafen GmbH', 'Isar GmbH', 'Jura Valves', 'Kranich', 'Lech Seals', 'Moor & Co', '北京 Trading']
const CITIES = ['Hamburg', 'Wien', 'Zürich', 'München', 'Lyon', null, 'Bern', 'Graz']
const REGIONS = ['DE', 'DE', 'DE', 'AT', 'AT', 'CH', 'FR', 'IT', 'NL', 'DE']
export const SALES_PEOPLE = ['mia@acme.test', 'eddie@acme.test', 'olivia@acme.test'] as const
const FIRST_DAY = parseDay('2025-01-01')!
const LAST_DAY = parseDay('2027-05-31')!
/** Hours and minutes by the clock of Hamburg: just after midnight, and just before it. */
const TIMES = ['00:05', '09:30', '11:00', '13:45', '15:10', '17:59', '23:50', '08:00', '00:00', '23:59']

/** A moment that is so late by the clock of Hamburg, as it is written in UTC. */
const inHamburg = (day: number, time: string): string => {
  const [hour, minute] = time.split(':').map(Number) as [number, number]
  const { day: utcDay, time: utcTime } = clockAt(momentOf({ day, time: BigInt(hour * 60 + minute) * 60_000_000_000n }, 'Europe/Berlin').moment, 'UTC')
  const seconds = Number(utcTime / 1_000_000_000n)
  return `${writeDay(utcDay)}T${pad(Math.floor(seconds / 3600), 2)}:${pad(Math.floor(seconds / 60) % 60, 2)}:${pad(seconds % 60, 2)}Z`
}
const cents = (value: number): string => `${value < 0 ? '-' : ''}${Math.floor(Math.abs(value) / 100)}.${pad(Math.abs(value) % 100, 2)}`

/** `orders`: how many of them. The other tables grow with it. */
export function figureRows(orders = 1_200): FigureRows {
  const next = chance(20_270)
  const customers = Math.max(12, Math.round(orders / 25))
  const customer = Array.from({ length: customers }, (_, at): FigureRow => ({
    customer_no: `C-${pad(at + 1, 4)}`, name: `${pick(COMPANIES, at)}${at < COMPANIES.length ? '' : ` ${Math.floor(at / COMPANIES.length) + 1}`}`, segment: pick(['trade', 'web', 'trade', 'key', 'web'], at),
    city: pick(CITIES, at), since: writeDay(parseDay('2024-06-15')! + ((at * 37) % 1000)), blocked: at % 9 === 4, contact: `person${at + 1}@customer.test`,
  }))
  const product = Array.from({ length: 16 }, (_, at): FigureRow => ({
    product_no: `P-${pad(at + 1, 3)}`, name: `${pick(['Pump', 'Valve', 'Seal', 'Wrench'], at)} ${10 + Math.floor(at / 4) * 5}`, group: pick(['pumps', 'valves', 'seals', 'tools'], at),
    list_price: cents(2_450 + at * 1_317), weight: at % 5 === 3 ? null : `${1 + (at % 7)}.${pad((at * 125) % 1000, 3)}`,
  }))
  const made: Pick<FigureRows, 'order' | 'order-line' | 'invoice' | 'complaint'> = { order: [], 'order-line': [], invoice: [], complaint: [] }
  for (let at = 0; at < orders; at++) {
    const day = FIRST_DAY + Math.floor((at * (LAST_DAY - FIRST_DAY)) / Math.max(1, orders - 1))
    const order_no = `O-${pad(at + 1, 6)}`
    const buyer = customer[next(customers)]!
    const region = pick(REGIONS, next(REGIONS.length))
    let sum = 0
    for (let line = 0; line < 1 + next(3); line++) {
      const item = product[next(product.length)]!
      const pieces = 1 + next(12)
      const amount = Math.round(Number(item.list_price) * 100) * pieces - next(500)
      sum += amount
      made['order-line'].push({ order_no, line_no: line + 1, product: item.product_no!, pieces, line_amount: cents(amount) })
    }
    const promised = day + 3 + next(10)
    const state = next(12) === 0 ? 'cancelled' : day > LAST_DAY - 12 || next(25) === 0 ? 'open' : 'shipped'
    const shipped = state === 'shipped' ? promised - 3 + next(5) : null
    made.order.push({
      order_no, order_day: inHamburg(day, pick(TIMES, next(TIMES.length))), customer: buyer.customer_no!, sales_person: pick(SALES_PEOPLE, next(3)), region, net_amount: cents(sum), state,
      promised_day: writeDay(promised), shipped_day: shipped === null ? null : writeDay(shipped), bank_account: next(4) === 0 ? null : `DE00MADEUP${pad(at, 6)}`,
    })
    if (shipped !== null) {
      const due = shipped + 30
      made.invoice.push({ invoice_no: `I-${pad(at + 1, 6)}`, customer: buyer.customer_no!, amount: cents(sum), currency: region === 'CH' ? 'CHF' : 'EUR', due_day: writeDay(due), paid_day: due - 8 > LAST_DAY || next(9) === 0 ? null : writeDay(Math.min(due - 8 + next(20), LAST_DAY)) })
    }
    if (next(6) === 0) {
      const isOrder = next(3) > 0
      const opened = Math.min(day + 5 + next(20), LAST_DAY)
      const isClosed = opened < LAST_DAY - 20 || next(2) === 0
      made.complaint.push({
        complaint_no: `K-${pad(made.complaint.length + 1, 5)}`, about: isOrder ? 'order' : 'product', about_no: isOrder ? order_no : product[next(product.length)]!.product_no!,
        opened: inHamburg(opened, pick(TIMES, next(TIMES.length))), closed: isClosed ? inHamburg(Math.min(opened + next(9), LAST_DAY), '23:58') : null, reason: pick(['late', 'broken', 'late', 'wrong', 'other'], next(5)), words: `Not good at all (${at})`,
      })
    }
  }
  return { customer, product, ...made }
}

// --- In a database --------------------------------------------------------------------------------------------------------

interface Types { text: (length: number) => string; amount: string; weight: string; count: string; yes: string; day: string; /** With a zone. */ instant: string; /** Without one. */ local: string }
const POSTGRES: Types = { text: (n) => `varchar(${n})`, amount: 'numeric(14, 2)', weight: 'numeric(9, 3)', count: 'int', yes: 'boolean', day: 'date', instant: 'timestamptz', local: 'timestamp' }
const MYSQL: Types = { ...POSTGRES, amount: 'decimal(14, 2)', weight: 'decimal(9, 3)', yes: 'tinyint(1)', instant: 'timestamp(3) null', local: 'datetime(3)' }
const TYPES: Record<SqlEngine, Types> = {
  postgresql: POSTGRES, mysql: MYSQL, mariadb: MYSQL,
  sqlserver: { ...POSTGRES, text: (n) => `nvarchar(${n})`, yes: 'bit', instant: 'datetimeoffset(3)', local: 'datetime2(3)' },
  oracle: { text: (n) => `varchar2(${n} char)`, amount: 'number(14, 2)', weight: 'number(9, 3)', count: 'number(9)', yes: 'number(1)', day: 'date', instant: 'timestamp(3) with time zone', local: 'timestamp(3)' },
  bigquery: { ...POSTGRES, text: (n) => `string(${n})`, count: 'int64', yes: 'bool', instant: 'timestamp', local: 'datetime' },
  databricks: { ...POSTGRES, amount: 'decimal(14, 2)', weight: 'decimal(9, 3)', instant: 'timestamp', local: 'timestamp_ntz' },
  redshift: { ...POSTGRES, amount: 'decimal(14, 2)', weight: 'decimal(9, 3)' },
  snowflake: { ...POSTGRES, amount: 'number(14, 2)', weight: 'number(9, 3)', count: 'number(9)', instant: 'timestamp_tz(9)', local: 'timestamp_ntz(9)' },
}
/** A backslash in a text begins another sign there. */
const BACKSLASH_BEGINS: readonly SqlEngine[] = ['mysql', 'mariadb', 'snowflake', 'redshift']
const HAS_YES: readonly SqlEngine[] = ['postgresql', 'snowflake', 'databricks', 'bigquery', 'redshift']
/** For a column with a value that the usual one has no room for. */
const WIDE_COUNT: Partial<Record<SqlEngine, string>> = { oracle: 'number(19)', bigquery: 'int64', snowflake: 'number(38)' }
/** The columns whose times have no zone in the database. */
const LOCAL: ReadonlySet<string> = new Set(['opened', 'closed'])

/** What makes the tables and fills them. `place`: where a table lies, with its quotes. */
export function figureStatements(engine: SqlEngine, rows: FigureRows, place: (table: FigureTable) => string, quoted: (name: string) => string, tables: readonly FigureTable[] = FIGURE_TABLES): string[] {
  const { objects } = figureMap()
  return tables.flatMap((table) => tableStatements(engine, objects[table]!.fields, rows[table], place(table), quoted))
}
/** One table with the fields of an object. `place`: where it lies, with its quotes. */
export function tableStatements(engine: SqlEngine, fields: BusinessObject['fields'], rows: readonly FigureRow[], place: string, quoted: (name: string) => string): string[] {
  const types = TYPES[engine]
  const names = Object.keys(fields)
  const typeOf = (name: string): string => {
    const { type, format } = fields[name] as { type: string; format?: string }
    const most = type === 'integer' || format === 'decimal' ? Math.max(0, ...rows.map((row) => String(row[name] ?? '').replace(/^-|\..*$/g, '').length)) : 0
    if (type === 'integer') return most > 9 ? WIDE_COUNT[engine] ?? 'bigint' : types.count
    if (format === 'decimal' && most > 12) return types.amount.replace('14, 2', '38, 2').replace('numeric', engine === 'bigquery' ? 'bignumeric' : 'numeric')
    if (type === 'boolean') return types.yes
    // a rate has more digits than an amount
    if (format === 'decimal') return name === 'weight' ? types.weight : name === 'euros' ? types.amount.replace('14, 2', '18, 6') : /_(?:by|per)$/.test(name) ? types.amount.replace('14, 2', '18, 9') : types.amount
    return format === 'date' ? types.day : format === 'date-time' ? (LOCAL.has(name) ? types.local : types.instant) : types.text(80)
  }
  const cell = (name: string, value: FigureValue): string => {
    if (value === null) return 'null'
    const { type, format } = fields[name] as { type: string; format?: string }
    if (type === 'boolean') return HAS_YES.includes(engine) ? String(value) : value === true ? '1' : '0'
    if (type === 'integer' || format === 'decimal') return String(value)
    if (format === 'date') return engine === 'sqlserver' ? `'${value}'` : `date '${value}'`
    if (format === 'date-time') return timeIn(engine, String(value).replace('T', ' ').replace('Z', ''), LOCAL.has(name))
    const text = String(value)
    if (engine === 'databricks' || engine === 'bigquery') return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n')}'`
    const own = `'${(BACKSLASH_BEGINS.includes(engine) ? text.replaceAll('\\', '\\\\') : text).replaceAll("'", "''")}'`
    return engine === 'sqlserver' ? `N${own}` : own
  }
  const columns = names.map((name) => quoted(columnIn(engine, fields[name]!.column ?? name)))
  const lines = rows.map((row) => names.map((name) => cell(name, row[name]!)).join(', '))
  const into = `insert into ${place} (${columns.join(', ')})`
  const fill: string[] = []
  for (let at = 0; at < lines.length; at += 100) {
    const some = lines.slice(at, at + 100)
    fill.push(engine === 'oracle' ? `${into} ${some.map((line) => `select ${line} from dual`).join(' union all ')}` : `${into} values ${some.map((line) => `(${line})`).join(', ')}`)
  }
  return [`create table ${place} (${names.map((name, at) => `${columns[at]} ${typeOf(name)}`).join(', ')})`, ...fill]
}
/** PostgreSQL has a day for "without an end" and one for "before all others", which count as the last day and the first one there is. After these statements they stand in their places. */
export function endlessStatements(fields: BusinessObject['fields'], place: string, quoted: (name: string) => string): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const { format, column = name } = field as { format?: string; column?: string }
    const own = quoted(columnIn('postgresql', column))
    const ends = format === 'date' ? ['9999-12-31', '0001-01-01'] : format === 'date-time' ? ['9999-12-31 23:59:59', '0001-01-01 00:00:00'] : []
    return ends.map((end, at) => `update ${place} set ${own} = '${at === 0 ? '' : '-'}infinity' where ${own} = '${end}${LOCAL.has(name) || format === 'date' ? '' : '+00'}'`)
  })
}
/** Oracle and Snowflake keep a name in big letters when nobody puts it in quotes, and so do the people who make tables there. */
export const columnIn = (engine: SqlEngine, column: string): string => (engine === 'oracle' || engine === 'snowflake' ? column.toUpperCase() : column)

function timeIn(engine: SqlEngine, utc: string, isLocal: boolean): string {
  switch (engine) {
    case 'oracle': return isLocal ? `timestamp '${utc}'` : `timestamp '${utc} +00:00'`
    case 'bigquery': return isLocal ? `datetime '${utc}'` : `timestamp '${utc}+00'`
    case 'databricks': return isLocal ? `cast('${utc}' as timestamp_ntz)` : `cast('${utc} +00:00' as timestamp)`
    case 'mysql':
    case 'mariadb': return `'${utc}'`
    default: return isLocal ? `'${utc}'` : `'${utc} +00:00'`
  }
}
