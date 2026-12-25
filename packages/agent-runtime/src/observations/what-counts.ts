/**
 * On what of everything that a run has read an action rests, and what of that is different now. It only computes.
 *
 * - Of the records that were read, those count whose key stands in the input of the action. When none does, all of them count.
 * - A field counts as it was read last. So after a refusal it is enough to read again what has changed.
 * - Where nobody can say what a field of the package is in the answers, everything counts.
 */
import type { Change, Counts, Observation } from '../contracts/index.ts'
import type { Json, JsonObject } from '../contracts/json.ts'
import { canonicalJson } from '../ledger/key.ts'
import { NamedValues, recordsIn, valuesNamed, without, type FoundRecord } from './records.ts'

export interface Seen {
  observation: Observation
  counts: readonly Counts[]
  /** Undefined: it is not kept any more, only its digest. */
  answer: Json | undefined
}

/** One thing that counts in an answer. */
interface Part {
  counts: Counts
  /** The key of a record; null: the answer as a whole. */
  record: string | null
  /** Null: all but `except`. */
  fields: readonly string[] | null
  except: readonly string[]
}

/** An answer that has to be read again. */
export interface Rest {
  seen: Seen
  parts: Part[]
}

/** The same record, or the same question, in one or several answers: the last one first. */
interface Unit {
  object: string
  record: string | null
  isNamed: boolean | null
  shown: Array<{ seen: Seen; counts: Counts; found: FoundRecord | null }>
}

const questionOf = ({ tool, input, forPerson }: Observation): string => canonicalJson([tool.kind, tool.id, input, forPerson])

/** `seen` is in the order in which it was read. */
export function whatCounts(seen: readonly Seen[], about: { object: string; input: JsonObject }): Rest[] {
  const lastFirst = [...new Map(seen.map((one) => [questionOf(one.observation), one])).values()].sort((a, b) => seen.indexOf(b) - seen.indexOf(a))
  const units = keep(unitsOf(lastFirst, new NamedValues(about.input)))
  const parts = new Map<Seen, Part[]>()
  const add = (one: Seen, part: Part) => parts.set(one, [...(parts.get(one) ?? []), part])

  for (const unit of units) {
    const wanted = unit.shown[0]!.counts.fields
    if (wanted === null) addAll(unit, add)
    else addWanted(unit, wanted, units, add)
  }
  return lastFirst.flatMap((one) => (parts.has(one) ? [{ seen: one, parts: parts.get(one)! }] : [])).reverse()
}

function unitsOf(lastFirst: readonly Seen[], input: NamedValues): Unit[] {
  const units = new Map<string, Unit>()
  const add = (id: Json[], unit: Omit<Unit, 'shown'>, shown: Unit['shown'][number]) => {
    const name = canonicalJson(id)
    const known = units.get(name)
    if (known) known.shown.push(shown)
    else units.set(name, { ...unit, shown: [shown] })
  }
  for (const one of lastFirst) {
    for (const counts of one.counts) {
      const { object, key } = counts
      const records = one.answer === undefined ? new Map<string, FoundRecord>() : recordsIn(one.answer, key)
      for (const [record, found] of records) add([object, 'record', record], { object, record, isNamed: input.names(object, key, found.key) }, { seen: one, counts, found })
      if (records.size > 0 || !counts.isAboutIt) continue
      const question = new NamedValues(one.observation.input)
      add([object, 'question', questionOf(one.observation)], { object, record: null, isNamed: question.isEmpty ? null : question.sharesOneWith(input) }, { seen: one, counts, found: null })
    }
  }
  return [...units.values()]
}

/** What is left of the units: an answer that says that it is about the object comes before one that only holds its key. */
function keep(all: readonly Unit[]): Unit[] {
  const units = all.map((unit) => (unit.shown.some(isAboutIt) ? { ...unit, shown: unit.shown.filter(isAboutIt) } : unit))
  const named = new Set(units.filter(({ isNamed }) => isNamed).map(({ object }) => object))
  return units.filter(({ object, isNamed, shown }) => isNamed === true || (isAboutIt(shown[0]!) && (isNamed === null || !named.has(object))))
}
const isAboutIt = ({ counts }: { counts: Counts }): boolean => counts.isAboutIt

type Add = (seen: Seen, part: Part) => void

/** All fields: from the last answer all that it has, and from those before what the later ones do not show. */
function addAll({ record, shown }: Unit, add: Add): void {
  const covered = new Set<string>()
  shown.forEach(({ seen, counts, found }, index) => {
    const names = found ? [...new Set(found.rows.flatMap((row) => Object.keys(row)))] : []
    const left = names.filter((name) => !covered.has(name) && !counts.except.includes(name))
    for (const name of names) covered.add(name)
    if (index === 0) add(seen, { counts, record, fields: null, except: counts.except })
    else if (left.length > 0) add(seen, { counts, record, fields: left, except: [] })
  })
}

/** The fields that the package names, each from the last answer that can have it. */
function addWanted(unit: Unit, wanted: readonly string[], units: readonly Unit[], add: Add): void {
  let left = [...wanted]
  for (const { seen, counts } of unit.shown) {
    const mine = left.filter((name) => !counts.missing.includes(name))
    if (mine.length > 0) add(seen, { counts, record: unit.record, fields: mine, except: [] })
    left = left.filter((name) => counts.missing.includes(name))
  }
  // another answer about the same object may have them, such as a balance that does not repeat the number of the account
  const others = units.filter((other) => other !== unit && other.object === unit.object && (other.record === null || unit.record === null))
  const isOpen = left.some((name) => !others.some((other) => other.shown.some(({ counts }) => !counts.missing.includes(name))))
  const [last] = unit.shown
  if (isOpen) add(last!.seen, { counts: last!.counts, record: unit.record, fields: null, except: last!.counts.except })
}

const isSame = (a: Json | undefined, b: Json | undefined): boolean => (a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b))

/** What is different. `now` is undefined when it cannot be read any more. */
export function changesIn({ seen: { observation: { observationId }, answer }, parts }: Rest, now: Json | undefined): Change[] {
  const whole = { observationId, record: null, field: null }
  // the records that it held are named one by one
  if (now === undefined && (answer === undefined || parts.some(({ record }) => record === null))) return [{ ...whole, isGone: true }]
  // only its digest is left, and it is another one
  if (answer === undefined) return [{ ...whole, isGone: false }]
  const changes = new Map<string, Change>()
  for (const part of parts) for (const change of inPart(part, answer, now ?? null)) changes.set(canonicalJson([change.record, change.field]), { observationId, ...change })
  return [...changes.values()]
}

function inPart({ counts, record, fields, except }: Part, before: Json, now: Json): Array<Omit<Change, 'observationId'>> {
  if (record === null) {
    if (fields) {
      return fields.flatMap((field) => {
        const [was, is] = [valuesNamed(before, field), valuesNamed(now, field)]
        return isSame(was, is) ? [] : [{ record, field, isGone: false, ...single('before', was), ...single('now', is) }]
      })
    }
    const [was, is] = [without(before, except), without(now, except)]
    if (isSame(was, is)) return []
    const both = [was, is].every((value) => typeof value === 'object' && value !== null && !Array.isArray(value)) ? ([was, is] as [JsonObject, JsonObject]) : null
    if (!both) return [{ record, field: null, isGone: false, before: was, now: is }]
    return namesOf(both).flatMap((field) => (isSame(both[0][field], both[1][field]) ? [] : [{ record, field, isGone: false, ...given('before', both[0][field]), ...given('now', both[1][field]) }]))
  }
  const all = recordsIn(before, counts.key)
  const [was, is] = [all.get(record)!, recordsIn(now, counts.key).get(record)]
  const label = counts.isKeyPersonal ? `number ${[...all.keys()].indexOf(record) + 1} of ${all.size}` : was.label
  if (!is) return [{ record: label, field: null, isGone: true }]
  const names = fields ?? namesOf([...was.rows, ...is.rows]).filter((name) => !except.includes(name))
  if (isSame(inOrder(was.rows, names), inOrder(is.rows, names))) return []
  const changed = names.filter((field) => !counts.key.includes(field) && !isSame(columnOf(was.rows, field).sort(byText), columnOf(is.rows, field).sort(byText)))
  // the values of a join are the same ones, in other rows
  if (changed.length === 0) return [{ record: label, field: null, isGone: false }]
  return changed.map((field) => ({ record: label, field, isGone: false, ...single('before', columnOf(was.rows, field)), ...single('now', columnOf(is.rows, field)) }))
}

const namesOf = (rows: readonly JsonObject[]): string[] => [...new Set(rows.flatMap((row) => Object.keys(row)))]
const byText = (a: Json, b: Json): number => (canonicalJson(a) < canonicalJson(b) ? -1 : 1)
/** A join may give its rows in another order each time. */
const inOrder = (rows: readonly JsonObject[], names: readonly string[]): Json[] => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => names.includes(name)))).sort(byText)
const columnOf = (rows: readonly JsonObject[], field: string): Json[] => rows.flatMap((row) => (row[field] === undefined ? [] : [row[field]]))
const given = <N extends string>(name: N, value: Json | undefined): { [K in N]?: Json } => (value === undefined ? {} : { [name]: value }) as { [K in N]?: Json }
const single = <N extends string>(name: N, values: readonly Json[]) => given(name, values.length < 2 ? values[0] : [...values])

/** The version that the system names for exactly the object that the action changes. Null: there is none, or it speaks of a whole list. */
export function versionFor(rests: ReadonlyArray<Rest & { version: string | null }>, object: string): { version: string | null; versionOf: string[] } {
  const named = rests.filter(({ seen, parts, version }) => {
    const mine = parts.filter(({ counts }) => counts.object === object)
    return version !== null && mine.length > 0 && mine.every((part) => isOfOne(seen, part))
  })
  return new Set(named.map(({ version }) => version)).size === 1 ? { version: named[0]!.version, versionOf: named.map(({ seen }) => seen.observation.observationId) } : { version: null, versionOf: [] }
}

const isOfOne = ({ answer }: Seen, { counts, record }: Part): boolean =>
  answer !== undefined && (record === null ? !Array.isArray(answer) : recordsIn(answer, counts.key).get(record)!.isAlone)
