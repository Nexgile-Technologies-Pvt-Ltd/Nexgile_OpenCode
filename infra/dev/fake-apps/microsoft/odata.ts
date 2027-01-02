/**
 * The query parameters of Microsoft Graph as the made-up one reads them (BAS-3, #1982): `$filter`, `$orderby`, `$select`, `$top`, `$skip`.
 * https://learn.microsoft.com/en-us/graph/filter-query-parameter and https://learn.microsoft.com/en-us/graph/query-parameters
 *
 * A filter that this does not understand is an error, never a filter that lets everything through.
 */
import { isRecord } from '../core.ts'

export class BadQuery extends Error {}

type Value = string | number | boolean | null | undefined
type Test = (item: unknown, names: Record<string, unknown>) => unknown

const TOKEN = /\s*(?:('(?:[^']|'')*')|(\d{4}-\d\d-\d\d(?:T[\d:.]+(?:Z|[+-]\d\d:\d\d)?)?)|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(-?\d+(?:\.\d+)?)|([A-Za-z_@][\w@.]*(?:\/[A-Za-z_][\w]*)*)|([(),:]))/giy

export interface Token { kind: 'text' | 'id' | 'date' | 'number' | 'name' | 'sign'; text: string }

export function tokensOf(text: string): Token[] {
  const out: Token[] = []
  TOKEN.lastIndex = 0
  let end = 0
  while (end < text.trimEnd().length) {
    TOKEN.lastIndex = end
    const found = TOKEN.exec(text)
    if (!found) throw new BadQuery(`Syntax error at position ${end} in '${text.slice(0, 200)}'.`)
    end = TOKEN.lastIndex
    const [, quoted, date, id, number, name, sign] = found
    if (quoted !== undefined) out.push({ kind: 'text', text: quoted.slice(1, -1).replaceAll("''", "'") })
    else if (date !== undefined) out.push({ kind: 'date', text: date })
    else if (id !== undefined) out.push({ kind: 'id', text: id })
    else if (number !== undefined) out.push({ kind: 'number', text: number })
    else if (name !== undefined) out.push({ kind: 'name', text: name })
    else out.push({ kind: 'sign', text: sign! })
  }
  return out
}

/** A field such as `from/emailAddress/address`, below the item or below a name of `any`. */
export function fieldOf(item: unknown, path: string, names: Record<string, unknown> = {}): unknown {
  const [first, ...rest] = path.split('/') as [string, ...string[]]
  let value: unknown = Object.hasOwn(names, first) ? names[first] : isRecord(item) ? item[first] : undefined
  for (const part of rest) value = isRecord(value) ? value[part] : undefined
  return value
}

const inSmall = (text: string): string => text.toLowerCase()
/** As the services compare: capitals and small letters are the same, and times by their moment. `same` writes two texts that are one for a service in the same way. */
function compared(left: unknown, right: Value, same = inSmall): number | null {
  if (left === undefined || left === null || right === null || right === undefined) return (left ?? null) === (right ?? null) ? 0 : null
  if (typeof left === 'number' && typeof right === 'number') return left - right
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right)
  if (typeof left !== 'string' || typeof right !== 'string') return null
  if (/^\d{4}-\d\d-\d\d/.test(left) && /^\d{4}-\d\d-\d\d/.test(right)) return Date.parse(left) - Date.parse(right)
  const [one, other] = [same(left), same(right)]
  return one < other ? -1 : one > other ? 1 : 0
}

/** How a text is looked for: Graph takes each sign as it is. */
export type Like = (value: string, part: string, how: 'contains' | 'startswith' | 'endswith') => boolean
const asItIs: Like = (value, part, how) => {
  const [whole, piece] = [value.toLowerCase(), part.toLowerCase()]
  return how === 'contains' ? whole.includes(piece) : how === 'startswith' ? whole.startsWith(piece) : whole.endsWith(piece)
}

/** Whether an item meets `$filter`. */
export function filterOf(text: string, like: Like = asItIs, same?: (text: string) => string): (item: unknown) => boolean {
  const tokens = tokensOf(text)
  let at = 0
  const bad = () => new BadQuery(`Invalid filter clause: '${text.slice(0, 200)}'.`)
  const sign = (which: string) => {
    if (tokens[at]?.kind !== 'sign' || tokens[at]!.text !== which) throw bad()
    at++
  }
  const word = (which: string) => tokens[at]?.kind === 'name' && tokens[at]!.text === which
  function literal(): Value {
    const token = tokens[at++]
    if (!token) throw bad()
    if (token.kind === 'text' || token.kind === 'id' || token.kind === 'date') return token.text
    if (token.kind === 'number') return Number(token.text)
    if (token.kind === 'name' && ['true', 'false', 'null'].includes(token.text)) return token.text === 'null' ? null : token.text === 'true'
    throw bad()
  }
  function single(): Test {
    if (word('not')) {
      at++
      const inner = single()
      return (item, names) => !inner(item, names)
    }
    if (tokens[at]?.kind === 'sign' && tokens[at]!.text === '(') {
      at++
      const inner = either()
      sign(')')
      return inner
    }
    const name = tokens[at++]
    if (name?.kind !== 'name') throw bad()
    if (['contains', 'startswith', 'endswith'].includes(name.text.toLowerCase()) && tokens[at]?.text === '(') {
      at++
      const field = tokens[at++]
      if (field?.kind !== 'name') throw bad()
      sign(',')
      const part = literal()
      sign(')')
      if (typeof part !== 'string') throw bad()
      if (word('eq')) {
        at++
        if (literal() !== true) throw bad()
      }
      const how = name.text.toLowerCase() as Parameters<Like>[2]
      return (item, names) => {
        const value = fieldOf(item, field.text, names)
        return typeof value === 'string' && like(value, part, how)
      }
    }
    const lambda = /^(.+)\/(any|all)$/i.exec(name.text)
    if (lambda && tokens[at]?.text === '(') {
      at++
      const variable = tokens[at++]
      if (variable?.kind !== 'name') throw bad()
      sign(':')
      const inner = either()
      sign(')')
      return (item, names) => {
        const list = fieldOf(item, lambda[1]!, names)
        const holds = (one: unknown) => inner(item, { ...names, [variable.text]: one }) === true
        return Array.isArray(list) && (lambda[2]!.toLowerCase() === 'any' ? list.some(holds) : list.every(holds))
      }
    }
    const operator = tokens[at++]
    if (operator?.kind !== 'name') throw bad()
    if (operator.text === 'in') {
      sign('(')
      const values = [literal()]
      while (tokens[at]?.text === ',') {
        at++
        values.push(literal())
      }
      sign(')')
      return (item, names) => values.some(value => compared(fieldOf(item, name.text, names), value, same) === 0)
    }
    const right = literal()
    const holds = ({ eq: n => n === 0, ne: n => n !== 0, gt: n => n !== null && n > 0, ge: n => n !== null && n >= 0, lt: n => n !== null && n < 0, le: n => n !== null && n <= 0 } as Record<string, (n: number | null) => boolean>)[operator.text]
    if (!holds) throw bad()
    return (item, names) => holds(compared(fieldOf(item, name.text, names), right, same))
  }
  function both(): Test {
    let left = single()
    while (word('and')) {
      at++
      const [a, b] = [left, single()]
      left = (item, names) => a(item, names) && b(item, names)
    }
    return left
  }
  function either(): Test {
    let left = both()
    while (word('or')) {
      at++
      const [a, b] = [left, both()]
      left = (item, names) => a(item, names) || b(item, names)
    }
    return left
  }
  const test = either()
  if (at !== tokens.length) throw bad()
  return item => test(item, {}) === true
}

/** The fields that a filter names, in the order in which they stand there. */
export const fieldsIn = (filter: string): string[] => tokensOf(filter).filter(t => t.kind === 'name' && !['and', 'or', 'not', 'eq', 'ne', 'gt', 'ge', 'lt', 'le', 'in', 'true', 'false', 'null', 'contains', 'startswith', 'endswith'].includes(t.text)).map(t => t.text)

export interface Order { field: string; down: boolean }
export function ordersOf(text: string): Order[] {
  return text.split(',').map((part) => {
    const found = /^\s*([A-Za-z_][\w/]*)(?:\s+(asc|desc))?\s*$/.exec(part)
    if (!found) throw new BadQuery(`The $orderby expression '${text.slice(0, 200)}' is not valid.`)
    return { field: found[1]!, down: found[2] === 'desc' }
  })
}
export function sorted<T>(items: readonly T[], orders: readonly Order[]): T[] {
  return [...items].sort((a, b) => {
    for (const { field, down } of orders) {
      const [left, right] = [fieldOf(a, field), fieldOf(b, field)] as [Value, Value]
      const n = compared(left, right) ?? (left === null || left === undefined ? -1 : 1)
      if (n !== 0) return down ? -n : n
    }
    return 0
  })
}

/** The fields that `$select` names. The id always comes, and what stands before the name with an `@`. */
export function selected(item: Record<string, unknown>, select: string | null): Record<string, unknown> {
  if (select === null) return item
  const names = new Set(select.split(',').map(name => name.trim().replace(/^microsoft\.graph\.\w+\//, '').split('/')[0]!.toLowerCase()))
  return Object.fromEntries(Object.entries(item).filter(([key]) => key === 'id' || key.startsWith('@') || names.has(key.toLowerCase())))
}

/** What is expanded comes along, also when `$select` does not name it: https://learn.microsoft.com/en-us/graph/query-parameters#expand */
export function chosenIn(query: URLSearchParams): string | null {
  const [select, expand] = [query.get('$select'), query.get('$expand')]
  return select === null || expand === null ? select : `${select},${expand.replace(/\([^)]*\)/g, '')}`
}

export function countIn(query: URLSearchParams, name: '$top' | '$skip', usual: number, least: number, most: number): number {
  const text = query.get(name)
  if (text === null) return usual
  if (!/^\d+$/.test(text) || Number(text) < least) throw new BadQuery(`Invalid value '${text.slice(0, 40)}' for ${name} query option found. The ${name} query option requires a non-negative integer value.`)
  if (Number(text) > most) throw new BadQuery(`The value of ${name} is at most ${most}.`)
  return Number(text)
}
