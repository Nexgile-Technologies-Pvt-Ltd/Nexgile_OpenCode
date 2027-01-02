/** Which name somebody meant who wrote another one: `timezone` is `timeZone`, `client_id` is `clientId`, and `aprover` is `approver`. */

import type { z } from 'zod'

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** How many letters have to be put in, taken out, changed or swapped with their neighbour to make one of the other. */
function lettersBetween(a: string, b: string): number {
  let before: number[] = []
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? before[j - 2]! + 1 : Infinity
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), swapped)
    }
    before = row
    row = next
  }
  return row[b.length]!
}

/** The one of `names` that is nearest to what somebody wrote. Null: none is near, or two are as near as each other. */
export function nearest(written: string, names: Iterable<string>): string | null {
  const wrote = plain(written)
  // a short name is near to many others
  const most = wrote.length < 4 ? 0 : wrote.length < 8 ? 1 : 2
  let best: { name: string; away: number } | null = null
  let isOne = true
  for (const name of names) {
    const other = plain(name)
    if (name === written || Math.abs(other.length - wrote.length) > most) continue
    const away = lettersBetween(wrote, other)
    if (away > most || (best && away > best.away)) continue
    isOne = best === null || away < best.away
    best = { name, away }
  }
  return best && isOne ? best.name : null
}

/** What this file needs of Zod's own description of a schema. */
interface Def {
  type: string
  innerType?: z.ZodType
  in?: z.ZodType
  element?: z.ZodType
  valueType?: z.ZodType
  options?: z.ZodType[]
  left?: z.ZodType
  right?: z.ZodType
  shape?: Record<string, z.ZodType>
  values?: unknown[]
  getter?: () => z.ZodType
}
const defOf = (schema: z.ZodType): Def => schema._zod.def as unknown as Def
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Another kind of connection has settings of its own, whose names would only mislead. */
const canBe = ({ shape = {} }: Def, value: unknown): boolean =>
  !isGroup(value) || Object.entries(shape).every(([name, field]) => defOf(field).type !== 'literal' || !(name in value) || defOf(field).values!.includes(value[name]))

/** The names that can stand at a place of a file, as its schema has them. `value`: what stands there. */
export function namesAt(schema: z.ZodType, path: ReadonlyArray<PropertyKey>, value: unknown): string[] {
  const def = defOf(schema)
  const into = (inner: z.ZodType | undefined, rest = path, of = value): string[] => (inner ? namesAt(inner, rest, of) : [])
  const [name, ...rest] = path
  const below = name !== undefined && typeof value === 'object' && value !== null ? (value as Record<PropertyKey, unknown>)[name] : undefined
  switch (def.type) {
    case 'object':
      if (!canBe(def, value)) return []
      return name === undefined ? Object.keys(def.shape!) : into(def.shape![String(name)], rest, below)
    case 'record':
      return name === undefined ? [] : into(def.valueType, rest, below)
    case 'array':
      return name === undefined ? [] : into(def.element, rest, below)
    case 'union':
      return def.options!.flatMap((option) => into(option))
    case 'intersection':
      return [...into(def.left), ...into(def.right)]
    case 'pipe':
      return into(def.in)
    case 'lazy':
      return into(def.getter!())
    default:
      return into(def.innerType)
  }
}
