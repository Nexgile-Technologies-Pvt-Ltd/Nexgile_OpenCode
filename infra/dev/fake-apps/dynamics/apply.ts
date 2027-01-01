/**
 * `$apply` of the made-up Dynamics: `filter(…)/groupby((statecode),aggregate($count as n,revenue with sum as total))`.
 * https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/aggregate-data (read on 1 January 2027): no group by a time, no order of what
 * was added up, no number of different values, and nothing from more than 50,000 rows.
 */
import { BadQuery } from '../microsoft/odata.ts'
import type { ColumnType } from './tables.ts'

export const MOST_ADDED = 50_000
export interface Applied {
  filter: string | null
  by: string[]
  parts: Array<{ how: 'count' | 'sum' | 'average' | 'min' | 'max'; name: string | null; as: string }>
}

/** The parts of a text between signs that stand outside of brackets and quotes. */
function split(text: string, sign: string): string[] {
  const parts = ['']
  let [depth, isQuoted] = [0, false]
  for (const one of text) {
    if (one === "'") isQuoted = !isQuoted
    else if (!isQuoted) depth += one === '(' ? 1 : one === ')' ? -1 : 0
    if (depth < 0) throw new BadQuery(`The $apply expression '${text.slice(0, 200)}' is not valid.`)
    if (one === sign && depth === 0 && !isQuoted) parts.push('')
    else parts[parts.length - 1] += one
  }
  if (depth !== 0 || isQuoted) throw new BadQuery(`The $apply expression '${text.slice(0, 200)}' is not valid.`)
  return parts.map((part) => part.trim())
}
const inside = (text: string, word: string): string | null => (text.startsWith(`${word}(`) && text.endsWith(')') ? text.slice(word.length + 1, -1) : null)

export function appliedIn(text: string): Applied {
  const bad = (why: string) => new BadQuery(`The $apply expression is not valid: ${why}.`)
  const steps = split(text, '/')
  const filter = inside(steps[0]!, 'filter')
  const rest = filter === null ? steps : steps.slice(1)
  if (rest.length !== 1) throw bad('this made-up service plays one filter, and behind it one groupby or aggregate')
  const grouped = inside(rest[0]!, 'groupby')
  const [names, added, ...more] = grouped === null ? [null, rest[0]!] : split(grouped, ',')
  const by = names === null ? [] : (/^\((.+)\)$/.exec(names!)?.[1]?.split(',').map((name) => name.trim()) ?? null)
  if (by === null || more.length > 0) throw bad('groupby takes its columns in brackets, and one aggregate')
  const sums = added === undefined ? [] : split(inside(added, 'aggregate') ?? (() => { throw bad(`'${added.slice(0, 60)}' is no aggregate`) })(), ',')
  const parts = sums.map((part): Applied['parts'][number] => {
    const count = /^\$count\s+as\s+(\w+)$/.exec(part)
    if (count) return { how: 'count', name: null, as: count[1]! }
    const [, name, how, as] = /^(\w+)\s+with\s+(\w+)\s+as\s+(\w+)$/.exec(part) ?? []
    if (name === undefined || !['sum', 'average', 'min', 'max'].includes(how!)) throw bad(`'${part.slice(0, 60)}' is not one of sum, average, min, max and $count`)
    return { how: how as 'sum', name, as: as! }
  })
  if (new Set([...by, ...parts.map(({ as }) => as)]).size !== by.length + parts.length) throw bad('a name stands there twice')
  return { filter, by, parts }
}

export type Plain = string | number | boolean | null
/** Each digit of an amount counts, and this language adds up in another way. */
const scaled = (value: number): bigint => BigInt(value.toFixed(10).replace('.', ''))
const unscaled = (sum: bigint): number => Number(`${sum < 0n ? '-' : ''}${String(sum < 0n ? -sum : sum).padStart(11, '0').replace(/(\d{10})$/, '.$1')}`)
function added(how: 'sum' | 'average' | 'min' | 'max', all: readonly Plain[], type: ColumnType): Plain {
  const there = all.filter((value) => value !== null)
  if (there.length === 0) return null
  if (how === 'min' || how === 'max') {
    const order = (value: Plain): number => (typeof value === 'string' ? Date.parse(value) : Number(value))
    return there.reduce((a, b) => ((how === 'min' ? order(b) < order(a) : order(b) > order(a)) ? b : a))
  }
  const sum = type === 'Double' ? (there as number[]).reduce((a, b) => a + b, 0) : unscaled((there as number[]).reduce((a, b) => a + scaled(b), 0n))
  return how === 'sum' ? sum : sum / there.length
}

/** What comes out. A column without a value is not in its row at all. */
export function addUp<T>(rows: readonly T[], { by, parts }: Applied, valueOf: (row: T, name: string) => Plain, typeOf: (name: string) => ColumnType, same: (text: string) => string): Array<Record<string, Plain>> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = JSON.stringify(by.map((name) => { const value = valueOf(row, name); return typeof value === 'string' ? same(value) : value }))
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  if (by.length === 0 && groups.size === 0) groups.set('[]', [])
  return [...groups.values()].map((group) => Object.fromEntries([
    ...parts.map(({ how, name, as }): [string, Plain] => [as, how === 'count' ? group.length : added(how, group.map((row) => valueOf(row, name!)), typeOf(name!))]),
    ...by.map((name): [string, Plain] => [name, valueOf(group[0]!, name)]),
  ].filter(([, value]) => value !== null)))
}
