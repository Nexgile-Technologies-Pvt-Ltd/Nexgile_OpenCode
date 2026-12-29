/**
 * OData in version 2 as SAP SuccessFactors speaks it: with "like", "in" and "tolower" in a filter, which the standard does not have in this way, with
 * days as "/Date(…)/", and with a number of 64 bits as "834L" in an address. What this does not understand is refused, because a filter that lets
 * everything through would hide a mistake.
 *
 * - https://userapps.support.sap.com/sap/support/knowledge/en/2772208 (like, tolower)
 * - https://userapps.support.sap.com/sap/support/knowledge/en/2736579 (in)
 */

/** "day" is a day without a time, "time" a moment, "number" a decimal, which stands in quotes in JSON, "id" a whole number of 64 bits, which does so too. */
export type Kind = 'text' | 'day' | 'time' | 'number' | 'yes' | 'id'
export type Value = string | number | boolean | null
/** A day is "2027-04-05", a moment milliseconds. */
export type Row = Readonly<Record<string, Value>>
export interface Link { to: string; one: boolean; rows: (row: Row) => Row[] }
export interface Entity { key: string; fields: Readonly<Record<string, Kind>>; links?: Readonly<Record<string, Link>>; rows: () => Row[] }
export type Entities = Readonly<Record<string, Entity>>

export class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
export const unknownField = (set: string, name: string) => new No(400, 'COE_PROPERTY_NOT_FOUND', `[COE0021]Invalid property names: ${set}/${name.slice(0, 80)}. Please check the property name and correct it.`)
const bad = (why: string) => new No(400, 'COE_GENERAL_BAD_REQUEST', `[COE0018]Invalid filter: ${why}`)

// ── A filter ─────────────────────────────────────────────────────────────────────

const TOKEN = /\s*(?:(datetimeoffset|datetime)'([^']*)'|'((?:[^']|'')*)'|(\d+(?:\.\d+)?)L?\b|([A-Za-z_][\w/]*)|([(),]))/y
interface Token { kind: 'datetime' | 'datetimeoffset' | 'text' | 'number' | 'name' | 'sign'; text: string }
function tokensOf(text: string): Token[] {
  const out: Token[] = []
  for (let end = 0; end < text.trimEnd().length; end = TOKEN.lastIndex) {
    TOKEN.lastIndex = end
    const found = TOKEN.exec(text)
    if (!found) throw bad(`nothing can be read at ${end}`)
    const [, literal, moment, quoted, number, name, sign] = found
    if (literal !== undefined) out.push({ kind: literal as 'datetime', text: moment! })
    else if (quoted !== undefined) out.push({ kind: 'text', text: quoted.replaceAll("''", "'") })
    else if (number !== undefined) out.push({ kind: 'number', text: number })
    else if (name !== undefined) out.push({ kind: 'name', text: name })
    else out.push({ kind: 'sign', text: sign! })
  }
  return out
}
type Fits = (row: Row) => boolean

function valueOf({ kind, text }: Token, field: Kind, name: string): Value {
  const wrong = () => bad(`the value ${JSON.stringify(text.slice(0, 60))} is none for ${name}`)
  if (field === 'day') { if (kind !== 'datetime' || !/^\d{4}-\d\d-\d\dT00:00:00$/.test(text) || Number.isNaN(Date.parse(text))) throw wrong(); return text.slice(0, 10) }
  if (field === 'time') { const at = Date.parse(text); if (kind !== 'datetimeoffset' || !/T.*Z$/.test(text) || Number.isNaN(at)) throw wrong(); return at }
  if (field === 'yes') { if (kind !== 'name' || !['true', 'false'].includes(text)) throw wrong(); return text === 'true' }
  if (field === 'number') { if (kind !== 'number') throw wrong(); return Number(text) }
  if (field === 'id') { if (kind !== 'number' && kind !== 'text') throw wrong(); return text }
  if (kind !== 'text') throw wrong()
  return text
}
/** As in SQL: "%" is any text, "_" is any sign, and letters are large or small. */
const like = (text: string, pattern: string): boolean => new RegExp(`^${[...pattern].map((one) => (one === '%' ? '.*' : one === '_' ? '.' : one.replace(/[$()*+./?[\\\]^{|}-]/g, String.raw`\$&`))).join('')}$`, 'su').test(text)

export function filterOf(entities: Entities, set: string, text: string): { fits: Fits; names: Set<string> } {
  const tokens = tokensOf(text)
  const names = new Set<string>()
  let at = 0
  const is = (kind: Token['kind'], ...texts: string[]) => tokens[at]?.kind === kind && texts.includes(tokens[at]!.text)
  const next = (): Token => { const one = tokens[at++]; if (!one) throw bad('it ends too early'); return one }
  const sign = (one: string) => { const found = next(); if (found.kind !== 'sign' || found.text !== one) throw bad(`"${one}" is missing`) }

  function field(): { kind: Kind; name: string; read: (row: Row) => Value } {
    const { kind, text: path } = next()
    if (kind !== 'name') throw bad('a property is missing')
    names.add(path)
    const read = (entity: string, parts: string[]): { kind: Kind; read: (row: Row) => Value } => {
      const [first = '', ...rest] = parts
      const { fields, links = {} } = entities[entity]!
      if (rest.length === 0) {
        if (!Object.hasOwn(fields, first)) throw unknownField(entity, first)
        return { kind: fields[first]!, read: (row) => row[first] ?? null }
      }
      const link = Object.hasOwn(links, first) ? links[first]! : undefined
      if (!link?.one) throw unknownField(entity, first)
      const inner = read(link.to, rest)
      return { kind: inner.kind, read: (row) => { const [one] = link.rows(row); return one ? inner.read(one) : null } }
    }
    return { name: path, ...read(set, path.split('/')) }
  }
  function comparison(): Fits {
    if (is('sign', '(')) { at++; const inner = either(); sign(')'); return inner }
    let change: ((text: string) => string) | null = null
    if (is('name', 'tolower', 'toupper') && tokens[at + 1]?.text === '(') {
      const lower = next().text === 'tolower'
      at++
      change = (one) => (lower ? one.toLowerCase() : one.toUpperCase())
    }
    const { kind, name, read } = field()
    if (change) { if (kind !== 'text') throw bad(`${name} is no text`); sign(')') }
    const value = (row: Row): Value => { const one = read(row); return change && typeof one === 'string' ? change(one) : one }
    const how = next()
    if (how.kind !== 'name') throw bad('an operator is missing')
    if (how.text === 'in') {
      const all = [valueOf(next(), kind, name)]
      while (is('sign', ',')) { at++; all.push(valueOf(next(), kind, name)) }
      return (row) => all.includes(value(row))
    }
    if (is('name', 'null') && ['eq', 'ne'].includes(how.text)) { at++; return (row) => (value(row) === null) === (how.text === 'eq') }
    const other = valueOf(next(), kind, name)
    if (how.text === 'like') { if (kind !== 'text') throw bad(`${name} is no text`); return (row) => { const one = value(row); return typeof one === 'string' && like(one, String(other)) } }
    const holds = { eq: (a: Value) => a === other, ne: (a: Value) => a !== other, gt: (a: Value) => a! > other!, ge: (a: Value) => a! >= other!, lt: (a: Value) => a! < other!, le: (a: Value) => a! <= other! }[how.text]
    if (!holds) throw bad(`there is no operator ${how.text}`)
    return (row) => { const one = value(row); return one !== null && holds(one) }
  }
  function both(): Fits { let one = comparison(); while (is('name', 'and')) { at++; const [a, b] = [one, comparison()]; one = (row) => a(row) && b(row) } return one }
  function either(): Fits { let one = both(); while (is('name', 'or')) { at++; const [a, b] = [one, both()]; one = (row) => a(row) || b(row) } return one }
  const fits = either()
  if (at < tokens.length) throw bad('something stands behind it')
  return { fits, names }
}

// ── What stands in an answer ────────────────────────────────────────────────────

export const dateIn = (day: string): string => `/Date(${Date.parse(day)})/`
const shown = (kind: Kind, value: Value): Value => (value === null ? null : kind === 'day' ? dateIn(String(value)) : kind === 'time' ? `/Date(${Number(value)}+0000)/` : kind === 'number' || kind === 'id' ? String(value) : value)

/** The columns that are asked for, with those of a record beside it as "manager/userId". Such a record comes only when it is opened too. */
export interface Wanted { fields: Set<string> | null; open: Map<string, Wanted> }
export function wantedOf(entities: Entities, set: string, select: string | null, expand: string | null): Wanted {
  const wanted: Wanted = { fields: select === null ? null : new Set(), open: new Map() }
  const linkOf = (entity: string, name: string): Link => { const { links = {} } = entities[entity]!; if (!Object.hasOwn(links, name)) throw unknownField(entity, name); return links[name]! }
  for (const path of (expand ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')) {
    let [at, entity] = [wanted, set]
    for (const name of path.split('/')) {
      const { to } = linkOf(entity, name)
      if (!at.open.has(name)) at.open.set(name, { fields: null, open: new Map() })
      ;[at, entity] = [at.open.get(name)!, to]
    }
  }
  for (const path of (select ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')) {
    const names = path.split('/')
    let [at, entity] = [wanted, set]
    names.forEach((name, index) => {
      if (index === names.length - 1 && Object.hasOwn(entities[entity]!.fields, name)) { (at.fields ??= new Set()).add(name); return }
      const { to } = linkOf(entity, name)
      const inner = at.open.get(name)
      if (!inner) throw new No(400, 'COE_GENERAL_BAD_REQUEST', `[COE0022]${name} is in $select and not in $expand.`)
      ;[at, entity] = [inner, to]
    })
  }
  return wanted
}
export function entryOf(entities: Entities, set: string, row: Row, wanted: Wanted, base: string): Record<string, unknown> {
  const { key, fields, links = {} } = entities[set]!
  const place = `${base}/${set}(${fields[key] === 'id' ? `${String(row[key])}L` : `'${encodeURIComponent(String(row[key]).replaceAll("'", "''"))}'`})`
  return {
    __metadata: { uri: place, type: `SFOData.${set}` },
    ...Object.fromEntries(Object.entries(fields).filter(([name]) => wanted.fields === null || wanted.fields.has(name)).map(([name, kind]) => [name, shown(kind, row[name] ?? null)])),
    ...Object.fromEntries(Object.entries(links).flatMap(([name, link]): Array<[string, unknown]> => {
      const inner = wanted.open.get(name)
      if (!inner) return wanted.fields === null ? [[name, { __deferred: { uri: `${place}/${name}` } }]] : []
      const rows = link.rows(row).map((one) => entryOf(entities, link.to, one, inner, base))
      return [[name, link.one ? (rows[0] ?? null) : { results: rows }]]
    })),
  }
}
