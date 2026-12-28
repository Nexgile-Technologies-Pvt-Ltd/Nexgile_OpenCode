/** What is different between two values of a setting, field by field, for people who look at a change before they go back or agree. */
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

export interface SettingDifference {
  /** The names of the fields down to it. An entry of a list that has a `name` stands under it. Empty: the whole value. */
  path: string[]
  /** Missing: it was not there. */
  before?: Json
  after?: Json
}

export const MOST_DIFFERENCES = 500

const isFields = (value: Json | undefined): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)
/** Entries by their names, when each has one of its own. */
function byName(value: Json | undefined): Map<string, Json> | null {
  if (!Array.isArray(value)) return null
  const named = new Map<string, Json>()
  for (const entry of value) {
    if (!isFields(entry) || typeof entry.name !== 'string' || named.has(entry.name)) return null
    named.set(entry.name, entry)
  }
  return named
}
const same = (a: Json | undefined, b: Json | undefined): boolean => a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b))

/** `isCut`: there are more than the list has. */
export function differencesOf(before: Json | undefined, after: Json | undefined): { differences: SettingDifference[]; isCut: boolean } {
  const differences: SettingDifference[] = []
  let isCut = false
  const add = (path: string[], a: Json | undefined, b: Json | undefined) => {
    if (differences.length >= MOST_DIFFERENCES) isCut = true
    else differences.push({ path, ...(a === undefined ? {} : { before: a }), ...(b === undefined ? {} : { after: b }) })
  }
  const look = (path: string[], a: Json | undefined, b: Json | undefined): void => {
    if (isCut || same(a, b)) return
    if (isFields(a) && isFields(b)) {
      for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) look([...path, name], Object.hasOwn(a, name) ? a[name] : undefined, Object.hasOwn(b, name) ? b[name] : undefined)
      return
    }
    const [from, to] = [byName(a), byName(b)]
    if (from && to && from.size + to.size > 0) {
      const count = differences.length
      for (const name of new Set([...from.keys(), ...to.keys()])) look([...path, name], from.get(name), to.get(name))
      // the same entries in another order
      if (differences.length === count) add(path, a, b)
      return
    }
    add(path, a, b)
  }
  look([], before, after)
  return { differences, isCut }
}
