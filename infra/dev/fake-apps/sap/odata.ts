/**
 * OData as SAP Gateway speaks it: version 2 for most services, version 4 for the new one of the orders. What a question may ask, what stands in an
 * answer, and what a body may hold. Everything that this does not understand is refused: a filter that lets everything through would hide a mistake.
 *
 * - https://www.odata.org/documentation/odata-version-2-0/uri-conventions/ and .../json-format/
 * - https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html
 */
import { isRecord } from '../core.ts'
import { type Kind, keptIn, placesOf, type Row, type Table, TABLES, type Value } from './tables.ts'

export class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: ReadonlyArray<{ code: string; message: string; target?: string }> = []) {
    super(message)
  }
}
const bad = (message: string) => new No(400, '005056A509B11EE1B9A8FEC11C21578E', message)

// ── Questions ───────────────────────────────────────────────────────────────────────────

const TOKEN = /\s*(?:(datetimeoffset|datetime)'([^']*)'|'((?:[^']|'')*)'|(\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?)|([A-Za-z_][\w/]*)|([(),]))/y
interface Token { kind: 'datetime' | 'datetimeoffset' | 'text' | 'bare' | 'name' | 'sign'; text: string }
function tokensOf(text: string): Token[] {
  const out: Token[] = []
  for (let end = 0; end < text.trimEnd().length; end = TOKEN.lastIndex) {
    TOKEN.lastIndex = end
    const found = TOKEN.exec(text)
    if (!found) throw bad(`Invalid token detected at position ${end} in the filter`)
    const [, literal, moment, quoted, bare, name, sign] = found
    if (literal !== undefined) out.push({ kind: literal as 'datetime', text: moment! })
    else if (quoted !== undefined) out.push({ kind: 'text', text: quoted.replaceAll("''", "'") })
    else if (bare !== undefined) out.push({ kind: 'bare', text: bare })
    else if (name !== undefined) out.push({ kind: 'name', text: name })
    else out.push({ kind: 'sign', text: sign! })
  }
  return out
}

/** Finds the rows below another one: `to_MaterialDocumentHeader/PostingDate`. */
export type Below = (table: Table, row: Row, link: string) => Row[]
type Read = (row: Row) => Value | undefined
function fieldOf(table: Table, path: string, below: Below): { kind: Kind; read: Read } {
  const [first, ...rest] = path.split('/') as [string, ...string[]]
  const link = table.links?.[first]
  if (rest.length === 0) {
    const kind = table.fields[first]
    if (kind === undefined) throw bad(`Property ${first} not found in type ${table.service}`)
    return { kind, read: row => row[first] }
  }
  if (link === undefined || link.one === undefined) throw bad(`${first} is no single record, so a filter cannot go through it`)
  const inner = fieldOf(TABLES[link.set]!, rest.join('/'), below)
  return { kind: inner.kind, read: row => { const [one] = below(table, row, first); return one && inner.read(one) } }
}

/** The literal has to be of the kind of its field, as the server checks it. */
function valueOf({ kind, text }: Token, field: Kind, isNew: boolean, path: string): Value {
  const wrong = () => bad(`Invalid value ${JSON.stringify(text)} for property ${path} (${String(field)})`)
  if (kind === 'name' && text === 'null') return null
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
const compare = (left: Value | undefined, right: Value): number | null => {
  const [a, b] = [left === '00000000' ? null : (left ?? null), right]
  if (a === null || b === null) return a === b ? 0 : null
  return a === b ? 0 : a < b ? -1 : 1
}

/** `$filter`. Capitals and small letters are two things, as in a table of SAP. */
export function filterOf(table: Table, text: string, isNew: boolean, below: Below): (row: Row) => boolean {
  const tokens = tokensOf(text)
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
    if (name.text === (isNew ? 'contains' : 'substringof')) {
      sign('(')
      const [first, , second] = [next(), sign(','), next()]
      sign(')')
      const [part, path] = isNew ? [second, first] : [first, second]
      const { kind, read } = fieldOf(table, path.text, below)
      if (part.kind !== 'text' || typeof kind !== 'number') throw bad(`${name.text} takes a text and a property`)
      return row => String(read(row) ?? '').includes(part.text)
    }
    const { kind, read } = fieldOf(table, name.text, below)
    const [how, literal] = [next(), next()]
    if (how.kind !== 'name' || !['eq', 'ne', 'ge', 'gt', 'le', 'lt'].includes(how.text)) throw bad(`${JSON.stringify(how.text)} is no comparison`)
    const value = valueOf(literal, kind, isNew, name.text)
    return row => {
      const found = compare(read(row), value)
      return how.text === 'eq' ? found === 0 : how.text === 'ne' ? found !== 0 : found !== null && (how.text === 'ge' ? found >= 0 : how.text === 'gt' ? found > 0 : how.text === 'le' ? found <= 0 : found < 0)
    }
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

export function sorted(table: Table, rows: readonly Row[], text: string, below: Below): Row[] {
  const orders = text.split(',').map(one => {
    const [path = '', way = 'asc', ...more] = one.trim().split(/\s+/)
    if (!['asc', 'desc'].includes(way) || more.length > 0) throw bad(`Invalid $orderby ${JSON.stringify(one)}`)
    return { read: fieldOf(table, path, below).read, sign: way === 'asc' ? 1 : -1 }
  })
  return [...rows].sort((a, b) => orders.reduce((found, { read, sign }) => found || sign * (compare(read(a) ?? '', read(b) ?? '') ?? 0), 0))
}

/** `$select` and `$expand` as a tree: the fields that are wanted at each place, and which links are opened. */
export interface Wanted { fields: Set<string> | null; open: Map<string, Wanted> }
export function wantedOf(table: Table, select: string | null, expand: string | null): Wanted {
  const top: Wanted = { fields: null, open: new Map() }
  const linkIn = (at: Table, name: string) => { const link = at.links?.[name]; if (link === undefined) throw bad(`Navigation property ${name} not found`); return TABLES[link.set]! }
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
  if (value === undefined) return kind === 'yes' ? false : kind === 'day' || kind === 'time' ? null : kind === 'amount' || kind === 'number' ? shown(kind, '0', currency, isNew, isExact) : ''
  if (value === null || typeof value === 'boolean' || typeof kind === 'number') return value
  // Not documented: a service that somebody has made with the fields of the table itself gives such a day as it lies there
  if (kind === 'day') return value === '00000000' || isNew ? value : `/Date(${Date.parse(value)})/`
  if (kind === 'time') return isNew ? value : `/Date(${Date.parse(value)}+0000)/`
  const text = withPlaces(value, kind === 'amount' ? placesOf(currency) : 3)
  return isNew && !isExact ? Number(text) : text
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
