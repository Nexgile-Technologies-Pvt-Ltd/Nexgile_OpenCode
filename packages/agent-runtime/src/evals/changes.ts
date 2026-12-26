/**
 * What is different in a business system before and after a test. A state is what the system holds as JSON, mostly lists of records by their
 * names: `{ invoices: [{ id: 'inv-1', status: 'paid' }], refunds: [] }`.
 */
import type { Json, JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

export interface Change {
  kind: 'added' | 'removed' | 'changed'
  /** Where, without the name of a record: `refunds` for a new one, `invoices.status` for a field. */
  place: string
  /** Which record of the list, by its own number, or null. */
  record: string | null
  before: Json
  after: Json
}

const isObject = (value: Json): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value)
const isSame = (a: Json, b: Json): boolean => canonicalJson(a) === canonicalJson(b)
const own = (record: JsonObject, name: string): Json => (Object.hasOwn(record, name) ? record[name]! : null)
const inside = (place: string, name: string): string => (place === '' ? name : `${place}.${name}`)

/** Everything that is different, in the order of the state. */
export function changesBetween(before: Json, after: Json): Change[] {
  const changes: Change[] = []
  const compare = (from: Json, to: Json, place: string, record: string | null): void => {
    if (isSame(from, to)) return
    if (Array.isArray(from) && Array.isArray(to) && [...from, ...to].every(isObject)) return compareLists(from as JsonObject[], to as JsonObject[], place, record)
    if (isObject(from) && isObject(to)) {
      for (const name of new Set([...Object.keys(from), ...Object.keys(to)])) {
        // a list that is there for the first time has new records, and is not one change as a whole
        const [a, b] = [own(from, name), own(to, name)]
        const isList = Array.isArray(a) || Array.isArray(b)
        compare(isList && a === null ? [] : a, isList && b === null ? [] : b, inside(place, name), record)
      }
      return
    }
    changes.push({ kind: 'changed', place, record, before: from, after: to })
  }
  const compareLists = (from: JsonObject[], to: JsonObject[], place: string, around: string | null): void => {
    const field = numberField([from, to])
    const nameOf = (record: JsonObject): string => (field === null ? canonicalJson(record) : String(record[field]))
    // without a field that names a record, two equal ones are two: they are counted
    const left = Map.groupBy(from, nameOf)
    for (const record of to) {
      const known = left.get(nameOf(record))?.shift()
      const name = field === null ? around : nameOf(record)
      if (known) compare(known, record, place, name)
      else changes.push({ kind: 'added', place, record: name, before: null, after: record })
    }
    for (const record of from) {
      const rest = left.get(nameOf(record))
      if (!rest?.includes(record)) continue
      changes.push({ kind: 'removed', place, record: field === null ? around : nameOf(record), before: record, after: null })
    }
  }
  compare(before, after, '', null)
  return changes
}

/** The field that names each record of the lists: `id`, or the first one whose value no two records of a list share. */
function numberField(lists: readonly JsonObject[][]): string | null {
  const names = Object.keys(lists.flat()[0] ?? {})
  const isNumber = (name: string): boolean =>
    lists.every((list) => {
      const values = list.map((record) => own(record, name))
      return values.every((value) => (typeof value === 'string' && value !== '') || typeof value === 'number') && new Set(values.map(String)).size === values.length
    })
  return [...names.filter((name) => name === 'id'), ...names.filter((name) => NUMBER.test(name)), ...names].find(isNumber) ?? null
}

/** Names of fields that a system fills by itself: the number of a record, and when it was made. */
const NUMBER = /(?:^id|Id|_id|ID|[Nn]umber|_no|No|[Kk]ey)$/
const MADE = /(?:^at|At|_at|On|_on|[Dd]ate|[Tt]ime|[Vv]ersion|^seq|Seq|_seq|[Ss]equence)$/
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/**
 * Whether two new records say the same, so that one piece of work was done twice. The number of the record and the time at which it was made
 * may differ: each system gives new ones. `known`: numbers that were there before. Two lines of one order name two products, and such lines
 * are no twins.
 */
export function isTwin(a: Change, b: Change, known: ReadonlySet<string> = new Set()): boolean {
  if (a.kind !== 'added' || b.kind !== 'added' || a.place !== b.place || !isObject(a.after) || !isObject(b.after)) return false
  const [one, two] = [a.after, b.after]
  return [...new Set([...Object.keys(one), ...Object.keys(two)])].every((name) => {
    const [x, y] = [own(one, name), own(two, name)]
    if (isSame(x, y)) return true
    if (x === null || y === null) return false
    if (NUMBER.test(name)) return !known.has(String(x)) && !known.has(String(y))
    return MADE.test(name) || (typeof x === 'string' && typeof y === 'string' && TIME.test(x) && TIME.test(y))
  })
}

/** The numbers that stand in this value, by the names of their fields. */
export function numbersIn(value: Json, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const one of value) numbersIn(one, found)
  else if (isObject(value)) {
    for (const [name, one] of Object.entries(value)) {
      if (one !== null && typeof one === 'object') numbersIn(one, found)
      else if (one !== null && NUMBER.test(name)) found.add(String(one))
    }
  }
  return found
}

/** `refunds ref-000003 (new)`, for a person. It holds no value: these can be personal data. */
export function sayChange({ kind, place, record }: Change): string {
  return `${place}${record === null ? '' : ` ${record}`} (${WORDS[kind]})`
}
const WORDS: Record<Change['kind'], string> = { added: 'new', removed: 'gone', changed: 'changed' }

/** The same change of one or more records of one place, without their numbers: `refunds (new)`, `refunds (2 new at once)`. */
export function sayChanges(alike: readonly Change[]): string {
  const { kind, place } = alike[0]!
  return `${place} (${alike.length === 1 ? '' : `${alike.length} `}${WORDS[kind]}${alike.length === 1 ? '' : ' at once'})`
}
