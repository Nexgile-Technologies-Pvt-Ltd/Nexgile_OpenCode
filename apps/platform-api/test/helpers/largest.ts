/**
 * The largest request that the schema of a route takes, close to one that is right (#2215): as many entries as a list may have, each text as
 * long as it may be, each number as high. What names something, such as an id, stays as the sample has it. `largest-values.integration.ts`
 * sends them, to find a form that takes what the service then cannot keep, or what the page cannot read again.
 */
import type { z } from 'zod'

/** A list without an end of its own gets so many. */
const ENTRIES_WITHOUT_END = 50
const MOST_ENTRIES = 1_000
/** So much of one list in all: a request has no room for more. */
const MOST_CHARS_OF_LIST = 900_000
const MOST_CHARS = 200_000
const CHARS_WITHOUT_END = 2_000
const MOST_KEYS = 100
/** They say which state somebody has seen, or which thing is meant: another one is wrong, and no larger. */
const SAME: ReadonlySet<string> = new Set(['was', 'version', 'base', 'number', 'rev', 'revision', 'seen', 'from', 'digest', 'sha256', 'etag', 'dryRun'])
/** For texts with a form of their own, when nothing longer fits. */
const OF_A_FORM = ['999999999999.999999', '999999999999', '99999999.999999', 'a', 'b1', 'en', '1', '1.5', '2027-01-01', '2027-01-01T00:00:00.000Z', '12:00', 'https://a.example.test', 'a@b.example.test', '#aabbcc', 'UTC', '0 6 * * 1']

// the inside of a schema has no types
type Schema = z.ZodType | undefined
const defOf = (schema: Schema): Record<string, any> => (schema as any)?._zod?.def ?? {}
const checksOf = (def: Record<string, any>): Array<Record<string, any>> => (def.checks ?? []).map((check: any) => check._zod?.def ?? {})
const fits = (schema: Schema, value: unknown): boolean => schema!.safeParse(value).success
const WRAPPED: ReadonlySet<string> = new Set(['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'readonly', 'catch'])
/** Of a pipe, the side that a request is written for. */
const sideOf = (def: Record<string, any>): z.ZodType => (defOf(def.in).type === 'transform' ? def.out : def.in)

function most(def: Record<string, any>, kind: 'max_length' | 'max_size' | 'less_than'): number | undefined {
  const all = checksOf(def).filter(({ check }) => check === kind).map((one) => (kind !== 'less_than' ? one.maximum : one.inclusive === false ? one.value - 1 : one.value))
  return all.length > 0 ? Math.min(...all) : undefined
}

/** `start`, then `letter` as often as there is room for it, and the number of the entry, so that no two of a list are the same. */
function filled(start: string, letter: string, length: number, at: number): string {
  const end = at > 0 ? String(at) : ''
  const room = Math.max(0, length - end.length - start.length)
  return start + letter.repeat(Math.floor(room / letter.length)) + 'x'.repeat(room % letter.length) + end
}

function largestText(schema: z.ZodType, def: Record<string, any>, sample: string | undefined, letter: string, at: number): string | undefined {
  if (def.format === 'uuid' || def.format === 'guid') return sample
  const length = Math.min(most(def, 'max_length') ?? CHARS_WITHOUT_END, MOST_CHARS)
  const hasForm = def.format !== undefined || checksOf(def).some(({ check }) => check === 'string_format')
  const all = [
    ...(hasForm ? [] : [filled('', letter, length, at)]),
    ...(sample ? [filled(sample, letter, length, at), filled(sample, 'x', length, at), filled(sample, sample.at(-1)!, length, at)] : []),
    filled('a', 'a', length, at), filled('', '9', length, at), filled('a', 'a', Math.min(length, 60), at), ...OF_A_FORM,
  ]
  return all.find((one) => fits(schema, one)) ?? sample
}

/** `only`: this place alone, such as `steps.title`, is as large as it may be, and the rest stays as the sample has it. */
export function largest(schema: Schema, sample: any, letter: string, only?: string, path = '', at = 0): any {
  const def = defOf(schema)
  if (!schema || (only !== undefined && only !== path && !only.startsWith(path === '' ? '' : `${path}.`))) return sample
  const next = only === path ? undefined : only
  const orSample = (made: unknown) => (made !== undefined && fits(schema, made) ? made : sample)
  const inside = (one: z.ZodType, value: unknown) => largest(one, value, letter, only, path, at)
  if (WRAPPED.has(def.type)) return orSample(inside(def.innerType, sample ?? undefined))
  switch (def.type) {
    case 'pipe':
      return orSample(inside(sideOf(def), sample))
    case 'lazy':
      return inside(def.getter(), sample)
    case 'object': {
      const made: Record<string, unknown> = sample && typeof sample === 'object' ? { ...sample } : {}
      for (const [key, one] of Object.entries<z.ZodType>(def.shape)) {
        if (next === undefined && SAME.has(key)) continue
        const value = largest(one, made[key], letter, next, path === '' ? key : `${path}.${key}`, at)
        if (value !== undefined) made[key] = value
      }
      return made
    }
    case 'array': {
      const given: unknown[] = Array.isArray(sample) ? sample : []
      if (next !== undefined) return given.length > 0 ? given.map((one, i) => largest(def.element, one, letter, next, path, i)) : sample
      return orSample(largestList(def, given, letter, path))
    }
    case 'record': {
      if (next !== undefined) return sample
      const made: Record<string, unknown> = Object.fromEntries(Object.entries(sample ?? {}).map(([key, one]) => [key, largest(def.valueType, one, letter, undefined, path)]))
      for (let i = Object.keys(made).length + 1; i <= Math.min(most(def, 'max_size') ?? ENTRIES_WITHOUT_END, MOST_KEYS); i++) {
        const [key, value] = [largest(def.keyType, undefined, 'a', undefined, path, i), largest(def.valueType, Object.values(sample ?? {})[0], letter, undefined, path, i)]
        if (typeof key !== 'string' || value === undefined) break
        made[key] = value
      }
      return orSample(made)
    }
    case 'union': {
      if (sample !== undefined) {
        const its = def.options.find((one: z.ZodType) => fits(one, sample))
        return its ? orSample(inside(its, sample)) : sample
      }
      return def.options.map((one: z.ZodType) => inside(one, undefined)).find((made: unknown) => made !== undefined && fits(schema, made))
    }
    case 'string':
      return largestText(schema, def, sample, letter, at)
    case 'number':
      return orSample(most(def, 'less_than') ?? (def.format !== undefined || checksOf(def).some(({ check }) => check === 'number_format') ? 2_147_483_647 : 1_000_000.123))
    case 'enum':
      return sample ?? Object.values(def.entries).at(-1)
    case 'literal':
      return sample ?? def.values[0]
    case 'boolean':
      return sample ?? true
    default:
      return sample
  }
}

function largestList(def: Record<string, any>, given: readonly unknown[], letter: string, path: string): unknown[] {
  const count = Math.min(most(def, 'max_length') ?? ENTRIES_WITHOUT_END, MOST_ENTRIES)
  const words = defOf(def.element).type === 'enum' ? Object.values(defOf(def.element).entries) : null
  const like = typeof given[0] === 'object' ? given[0] : undefined
  const made = given.slice(0, count).map((one, i) => largest(def.element, one, letter, undefined, path, i))
  let chars = JSON.stringify(made).length
  while (made.length < count && chars < MOST_CHARS_OF_LIST) {
    const one = words ? words.find((word) => !made.includes(word)) : largest(def.element, like, letter, undefined, path, made.length + 1)
    if (one === undefined || !fits(def.element, one)) break
    made.push(one)
    chars += JSON.stringify(one).length
  }
  return made
}

/** Each place of a request by itself: the fields of its objects, and a list as a whole too. */
export function placesOf(schema: Schema, sample: any, path = ''): string[] {
  const def = defOf(schema)
  if (WRAPPED.has(def.type)) return placesOf(def.innerType, sample, path)
  switch (def.type) {
    case 'pipe':
      return placesOf(sideOf(def), sample, path)
    case 'lazy':
      return placesOf(def.getter(), sample, path)
    case 'union':
      return placesOf(def.options.find((one: z.ZodType) => sample !== undefined && fits(one, sample)), sample, path)
    case 'object':
      return sample === undefined && path !== '' ? [path] : Object.entries<z.ZodType>(def.shape).flatMap(([key, one]) => placesOf(one, sample?.[key], path === '' ? key : `${path}.${key}`))
    case 'array':
      return [path, ...(Array.isArray(sample) && typeof sample[0] === 'object' ? placesOf(def.element, sample[0], path).filter((one) => one !== path) : [])]
    default:
      return [path]
  }
}
