/**
 * OData as SAP Gateway speaks it: version 2 for most services, version 4 for the new one of the orders. What a question may ask, what stands in an
 * answer, and what a body may hold. Everything that this does not understand is refused: a filter that lets everything through would hide a mistake.
 *
 * - https://www.odata.org/documentation/odata-version-2-0/uri-conventions/ and .../json-format/
 * - https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html
 */
import { isRecord } from '../core.ts'
import { type Kind, keptIn, type OwnField, placesOf, type Row, type Table, TABLES, type Value } from './tables.ts'

export class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: ReadonlyArray<{ code: string; message: string; target?: string }> = []) {
    super(message)
  }
}
const bad = (message: string) => new No(400, '005056A509B11EE1B9A8FEC11C21578E', message)

// ── Questions ───────────────────────────────────────────────────────────────────────────

const TOKEN = /\s*(?:(datetimeoffset|datetime|guid|time)'([^']*)'|'((?:[^']|'')*)'|(\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}|\d\d:\d\d:\d\d)|(-?\d+(?:\.\d+)?[MmLlDdFf]?)(?!\w)|([A-Za-z_]\w*(?:\/\w+)*)|([(),]))/y
interface Token { kind: 'datetime' | 'datetimeoffset' | 'guid' | 'time' | 'text' | 'bare' | 'number' | 'name' | 'sign'; text: string }
function tokensOf(text: string): Token[] {
  const out: Token[] = []
  for (let end = 0; end < text.trimEnd().length; end = TOKEN.lastIndex) {
    TOKEN.lastIndex = end
    const found = TOKEN.exec(text)
    if (!found) throw bad(`Invalid token detected at position ${end} in the filter`)
    const [, literal, inside, quoted, bare, number, name, sign] = found
    if (literal !== undefined) out.push({ kind: literal as 'datetime', text: inside! })
    else if (quoted !== undefined) out.push({ kind: 'text', text: quoted.replaceAll("''", "'") })
    else if (bare !== undefined) out.push({ kind: 'bare', text: bare })
    else if (number !== undefined) out.push({ kind: 'number', text: number })
    else if (name !== undefined) out.push({ kind: 'name', text: name })
    else out.push({ kind: 'sign', text: sign! })
  }
  return out
}

/** Finds the rows below another one: `to_MaterialDocumentHeader/PostingDate`. */
export type Below = (table: Table, row: Row, link: string) => Row[]
type Read = (row: Row) => Value | undefined
export type Tables = Readonly<Record<string, Table>>
function fieldOf(tables: Tables, table: Table, path: string, below: Below): { kind: Kind; read: Read } {
  const [first, ...rest] = path.split('/') as [string, ...string[]]
  const link = table.links?.[first]
  if (rest.length === 0) {
    const kind = table.fields[first]
    if (kind === undefined) throw bad(`Property ${first} not found in type ${table.service}`)
    return { kind, read: row => row[first] }
  }
  if (link === undefined || link.one === undefined) throw bad(`${first} is no single record, so a filter cannot go through it`)
  const inner = fieldOf(tables, tables[link.set]!, rest.join('/'), below)
  return { kind: inner.kind, read: row => { const [one] = below(table, row, first); return one && inner.read(one) } }
}

/** The literal has to be of the kind of its field, as the server checks it. */
function valueOf({ kind, text }: Token, field: Kind, isNew: boolean, path: string): Value {
  const wrong = () => bad(`Invalid value ${JSON.stringify(text)} for property ${path} (${String(field)})`)
  if (typeof field === 'object') return ownValue({ kind, text }, field, isNew, path, wrong)
  if (kind === 'name' && text === 'null') return null
  if (field === 'amount' || field === 'number') { if (kind !== 'number' || (isNew ? /[a-z]$/i : /[^Mm]$/).test(text)) throw wrong(); return text.replace(/m$/i, '') }
  if (field === 'yes') { if (kind !== 'name' || !['true', 'false'].includes(text)) throw wrong(); return text === 'true' }
  if (field === 'day') {
    const day = isNew ? (kind === 'bare' && /^\d{4}-\d\d-\d\d$/.test(text) ? text : null) : kind === 'datetime' && /^\d{4}-\d\d-\d\dT00:00:00$/.test(text) ? text.slice(0, 10) : null
    if (day === null) throw wrong()
    return day
  }
  if (field === 'time') {
    if (kind !== (isNew ? 'bare' : 'datetimeoffset') || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(text)) throw wrong()
    return text
  }
  if (typeof field !== 'number' || kind !== 'text') throw wrong()
  if (text.length > field) throw bad(`The value of property ${path} is longer than ${field} signs`)
  return text
}
/** A value of a field that a company has made, in the form that lies in its rows. */
function ownValue({ kind, text }: Token, field: OwnField, isNew: boolean, path: string, wrong: () => No): Value {
  if (kind === 'name' && text === 'null') { if (field.nullable !== true) throw wrong(); return null }
  const as = (form: boolean): string => { if (!form) throw wrong(); return text }
  switch (field.type) {
    case 'Edm.String': {
      if (as(kind === 'text').length > (field.length ?? Number.POSITIVE_INFINITY)) throw bad(`The value of property ${path} is longer than ${field.length!} signs`)
      // as SAP turns what people write into what lies in the table, and a space at the end is none
      return stored(text, field)
    }
    case 'Edm.Guid': return as(kind === (isNew ? 'bare' : 'guid') && text.length === 36).toLowerCase()
    case 'Edm.Int32': { as(kind === 'number' && /^-?\d+$/.test(text)); if (Math.abs(Number(text)) > 2_147_483_647) throw wrong(); return text }
    case 'Edm.Int64': return as(kind === 'number' && (isNew ? /^-?\d+$/ : /^-?\d+[Ll]$/).test(text)).replace(/l$/i, '')
    case 'Edm.Decimal': {
      const [whole, part = ''] = as(kind === 'number' && (isNew ? /\d$/ : /[Mm]$/).test(text)).replace(/m$/i, '').split('.') as [string, string?]
      // it is turned into a packed number with these digits, and one with more of them does not fit
      if (part.length > (field.scale ?? 0) || whole.replace('-', '').length > (field.precision ?? 31) - (field.scale ?? 0)) throw wrong()
      return text.replace(/m$/i, '')
    }
    case 'Edm.Double': return as(kind === 'number').replace(/[df]$/i, '')
    case 'Edm.Boolean': return as(kind === 'name' && ['true', 'false'].includes(text)) === 'true'
    case 'Edm.Date': return as(kind === 'bare' && /^\d{4}-\d\d-\d\d$/.test(text))
    case 'Edm.DateTime': { as(kind === 'datetime' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?$/.test(text)); return field.format === 'Date' ? text.slice(0, 10) : text }
    case 'Edm.DateTimeOffset': {
      as(kind === (isNew ? 'bare' : 'datetimeoffset') && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?Z$/.test(text))
      if ((/\.(\d+)Z$/.exec(text)?.[1]?.length ?? 0) > (field.precision ?? 0)) throw wrong()
      return text
    }
    case 'Edm.Time': case 'Edm.TimeOfDay': return as(kind === (isNew ? 'bare' : 'time'))
  }
}
const stored = (text: string, { format }: Pick<OwnField, 'format'>): string => { const bare = text.replace(/ +$/, ''); return format === 'UpperCase' ? bare.toUpperCase() : format === 'NonNegative' ? bare.replace(/^0+(?=\d)/, '') : bare }

const isNumber = (kind: Kind): boolean => kind === 'amount' || kind === 'number' || (typeof kind === 'object' && /Int|Decimal|Double/.test(kind.type))
const isTime = (kind: Kind): boolean => kind === 'day' || kind === 'time' || (typeof kind === 'object' && /Date/.test(kind.type))
/** Two numbers are compared with all their digits, and the day for "none" stands before the others, because that is what lies in the table. */
function compare(kind: Kind, left: Value | undefined, right: Value): number | null {
  // ABAP knows no "without a value": a text is empty then, a number 0 and a box not ticked
  const nothing = isTime(kind) || (typeof kind === 'object' && kind.nullable === true) ? null : isNumber(kind) ? '0' : kind === 'yes' || (typeof kind === 'object' && kind.type === 'Edm.Boolean') ? false : ''
  const [a, b] = [left === '00000000' ? null : (left ?? nothing), right]
  if (a === null && b !== null && isTime(kind)) return -1
  if (a === null || b === null) return a === b ? 0 : null
  if (isNumber(kind)) return Math.sign(digitsOf(a) < digitsOf(b) ? -1 : digitsOf(a) > digitsOf(b) ? 1 : 0)
  const own = typeof kind === 'object' && typeof a === 'string' ? stored(a, kind) : a
  // a second without digits behind the point is the same one
  const [one, other] = isTime(kind) ? [String(own).replace(/(?:\.0+)?Z?$/, ''), String(b).replace(/(?:\.0+)?Z?$/, '')] : [own, b]
  return one === other ? 0 : one < other ? -1 : 1
}
const digitsOf = (value: Value): bigint => { const [whole, part = ''] = String(value).split('.') as [string, string?]; return BigInt(`${whole}${part.padEnd(12, '0').slice(0, 12)}`) }

/** `$filter`. Capitals and small letters are two things, as in a table of SAP. */
export function filterOf(tables: Tables, table: Table, text: string, isNew: boolean, below: Below): (row: Row) => boolean {
  const tokens = tokensOf(text)
  const asked = new Set<string>()
  let at = 0
  type Test = (row: Row) => boolean
  const isWord = (word: string) => tokens[at]?.kind === 'name' && tokens[at]!.text === word
  const sign = (which: string) => { if (tokens[at]?.kind !== 'sign' || tokens[at]!.text !== which) throw bad(`"${which}" is missing in the filter`); at++ }
  const next = (): Token => { const token = tokens[at++]; if (!token) throw bad('The filter ends too early'); return token }
  function single(): Test {
    if (tokens[at]?.kind === 'sign' && tokens[at]!.text === '(') {
      at++
      const inner = either()
      sign(')')
      return inner
    }
    const name = next()
    if (name.kind !== 'name') throw bad(`${JSON.stringify(name.text)} is no property`)
    if ([isNew ? 'contains' : 'substringof', 'startswith', 'endswith'].includes(name.text)) {
      sign('(')
      const [first, , second] = [next(), sign(','), next()]
      sign(')')
      if (isWord('eq')) { at++; if (next().text !== 'true') throw bad(`${name.text} is true or not there`) }
      const [part, path] = name.text === 'substringof' ? [first, second] : [second, first]
      const { kind, read } = fieldOf(tables, table, path.text, below)
      if (part.kind !== 'text' || !(typeof kind === 'number' || (typeof kind === 'object' && kind.type === 'Edm.String'))) throw bad(`${name.text} takes a text and a property`)
      mayAsk(kind, path.text, 'like')
      // Not documented: a pattern of ABAP does not look at small and large letters
      const shape = (text: string): string => (typeof kind === 'object' ? text.toLowerCase() : text)
      return row => { const found = shape(String(read(row) ?? '')); return name.text === 'startswith' ? found.startsWith(shape(part.text)) : name.text === 'endswith' ? found.endsWith(shape(part.text)) : found.includes(shape(part.text)) }
    }
    const { kind, read } = fieldOf(tables, table, name.text, below)
    const [how, literal] = [next(), next()]
    if (how.kind !== 'name' || !['eq', 'ne', 'ge', 'gt', 'le', 'lt'].includes(how.text)) throw bad(`${JSON.stringify(how.text)} is no comparison`)
    mayAsk(kind, name.text, how.text)
    const value = valueOf(literal, kind, isNew, name.text)
    return row => {
      const found = compare(kind, read(row), value)
      return how.text === 'eq' ? found === 0 : how.text === 'ne' ? found !== 0 : found !== null && (how.text === 'ge' ? found >= 0 : how.text === 'gt' ? found > 0 : how.text === 'le' ? found <= 0 : found < 0)
    }
  }
  function mayAsk(kind: Kind, path: string, how: string): void {
    if (typeof kind !== 'object') return
    if (kind.filterable === false) throw bad(`Property ${path} cannot be used in a filter`)
    if (kind.only !== undefined && (how !== 'eq' || (kind.only === 'single-value' && asked.has(path)))) throw bad(`Property ${path} takes ${kind.only === 'single-value' ? 'one value' : 'single values'} only`)
    asked.add(path)
  }
  function both(): Test {
    let test = single()
    while (isWord('and')) { at++; const [left, right] = [test, single()]; test = row => left(row) && right(row) }
    return test
  }
  function either(): Test {
    let test = both()
    while (isWord('or')) { at++; const [left, right] = [test, both()]; test = row => left(row) || right(row) }
    return test
  }
  const whole = either()
  if (at < tokens.length) throw bad(`${JSON.stringify(tokens[at]!.text)} is too much in the filter`)
  return whole
}

export function sorted(tables: Tables, table: Table, rows: readonly Row[], text: string, below: Below): Row[] {
  const orders = text.split(',').map(one => {
    const [path = '', way = 'asc', ...more] = one.trim().split(/\s+/)
    if (!['asc', 'desc'].includes(way) || more.length > 0) throw bad(`Invalid $orderby ${JSON.stringify(one)}`)
    const { kind, read } = fieldOf(tables, table, path, below)
    if (typeof kind === 'object' && kind.sortable === false) throw bad(`Property ${path} cannot be sorted`)
    return { kind, read, sign: way === 'asc' ? 1 : -1 }
  })
  // what has no value stands before everything else
  const order = (kind: Kind, a: Value, b: Value): number => (a === null || b === null ? Number(a !== null) - Number(b !== null) : (compare(kind, a, b) ?? 0))
  return [...rows].sort((a, b) => orders.reduce((found, { kind, read, sign }) => found || sign * order(kind, read(a) ?? null, read(b) ?? null), 0))
}

/** `$select` and `$expand` as a tree: the fields that are wanted at each place, and which links are opened. */
export interface Wanted { fields: Set<string> | null; open: Map<string, Wanted> }
export function wantedOf(tables: Tables, table: Table, select: string | null, expand: string | null): Wanted {
  const top: Wanted = { fields: null, open: new Map() }
  const linkIn = (at: Table, name: string) => { const link = at.links?.[name]; if (link === undefined) throw bad(`Navigation property ${name} not found`); return tables[link.set]! }
  for (const path of expand?.split(',') ?? []) {
    let [place, inner] = [top, table]
    for (const name of path.trim().split('/')) {
      inner = linkIn(inner, name)
      if (!place.open.has(name)) place.open.set(name, { fields: null, open: new Map() })
      place = place.open.get(name)!
    }
  }
  for (const path of select?.split(',') ?? []) {
    let [place, inner] = [top, table]
    const parts = path.trim().split('/')
    for (const name of parts.slice(0, -1)) {
      inner = linkIn(inner, name)
      place = place.open.get(name) ?? (() => { throw bad(`${name} is selected and not expanded`) })()
    }
    const last = parts.at(-1)!
    if (inner.fields[last] === undefined && inner.links?.[last] === undefined) throw bad(`Property ${last} not found in type ${inner.service}`)
    ;(place.fields ??= new Set()).add(last)
  }
  return top
}

// ── Answers ─────────────────────────────────────────────────────────────────────────────

export const currencyIn = (row: Row): string => String(row.DocumentCurrency ?? row.TransactionCurrency ?? 'EUR')
const withPlaces = (text: string, places: number): string => { const [whole, part = ''] = text.split('.') as [string, string?]; return places === 0 ? whole : `${whole}.${part.padEnd(places, '0')}` }
/** How a value stands in an answer. An amount has the places of its currency, a number has three. */
export function shown(kind: Kind, value: Value | undefined, currency: string, isNew: boolean, isExact: boolean): unknown {
  if (typeof kind === 'object') return ownShown(kind, value ?? null, isNew, isExact)
  if (value === undefined) return kind === 'yes' ? false : kind === 'day' || kind === 'time' ? null : kind === 'amount' || kind === 'number' ? shown(kind, '0', currency, isNew, isExact) : ''
  if (value === null || typeof value === 'boolean' || typeof kind === 'number') return value
  // Not documented: a service that somebody has made with the fields of the table itself gives such a day as it lies there
  if (kind === 'day') return value === '00000000' || isNew ? value : `/Date(${Date.parse(value)})/`
  if (kind === 'time') return isNew ? value : `/Date(${Date.parse(value)}+0000)/`
  const text = withPlaces(value, kind === 'amount' ? placesOf(currency) : 3)
  return isNew && !isExact ? Number(text) : text
}

function ownShown({ type, scale = 0, nullable }: OwnField, value: Value, isNew: boolean, isExact: boolean): unknown {
  if (value === null) return nullable === true || /Date|Time/.test(type) ? null : type === 'Edm.Boolean' ? false : type === 'Edm.Decimal' ? ownShown({ type, scale }, '0', isNew, isExact) : /Int|Double/.test(type) ? 0 : ''
  if (typeof value === 'boolean') return value
  switch (type) {
    case 'Edm.Decimal': { const text = withPlaces(value, scale); return isNew && !isExact ? Number(text) : text }
    case 'Edm.Int32': return Number(value)
    case 'Edm.Int64': return isNew && !isExact ? Number(value) : value
    case 'Edm.Double': return isNew ? Number(value) : value
    case 'Edm.DateTime': return `/Date(${Date.parse(value.length === 10 ? value : `${value}Z`)})/`
    case 'Edm.DateTimeOffset': return isNew ? value : `/Date(${Date.parse(value)}+0000)/`
    case 'Edm.Time': { const [hours, minutes, seconds] = value.split(':'); return `PT${hours}H${minutes}M${seconds}S` }
    default: return value
  }
}

/** The version of a record. It has signs in it that do not stand as they are in a header of everybody's making. */
export const versionOf = (count: number): string => `W/"datetimeoffset'2027-01-01T00%3A00%3A${String(count % 60).padStart(2, '0')}.${String(count).padStart(7, '0')}Z'"`

// ── Bodies ──────────────────────────────────────────────────────────────────────────────

/** What a body says of one record, with the records below it. Version 2 of OData takes a number with places only as a text. */
export function readBody(set: string, body: unknown): { row: Row; below: Map<string, Array<ReturnType<typeof readBody>>> } {
  const table = TABLES[set]!
  if (!isRecord(body)) throw bad('Error during deserialization of the body')
  const row: Row = {}
  const below = new Map<string, Array<ReturnType<typeof readBody>>>()
  for (const [name, value] of Object.entries(body)) {
    const link = table.links?.[name]
    if (link !== undefined) {
      const all: unknown = isRecord(value) && Array.isArray(value.results) ? value.results : value
      if (!Array.isArray(all)) throw bad(`${name} is a list of records`)
      below.set(name, all.map(one => readBody(keptIn(link.set), one)))
      continue
    }
    const kind = table.fields[name]
    if (kind === undefined) throw bad(`Property ${name} not found in type ${table.service}`)
    row[name] = written(name, kind, value)
  }
  return { row, below }
}
function written(name: string, kind: Kind, value: unknown): Value {
  const wrong = () => bad(`Property '${name}' at offset '0' has invalid value '${String(value).slice(0, 40)}'`)
  if (kind === 'yes') { if (typeof value !== 'boolean') throw wrong(); return value }
  if (value === null && (kind === 'day' || kind === 'time')) return null
  if (typeof value !== 'string') throw wrong()
  if (typeof kind === 'number') { if (value.length > kind) throw bad(`Property '${name}' has a value of ${value.length} signs, and ${kind} are the most`); return value }
  if (kind === 'day') {
    const [, ms, day] = /^(?:\/Date\((-?\d+)\)\/|(\d{4}-\d\d-\d\d)T00:00:00)$/.exec(value) ?? []
    if (ms === undefined && day === undefined) throw wrong()
    return day ?? new Date(Number(ms)).toISOString().slice(0, 10)
  }
  if (!/^-?\d{1,20}(\.\d{1,3})?$/.test(value) || kind === 'time') throw wrong()
  return value
}
