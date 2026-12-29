/**
 * On what of everything that a run has read an action rests, and what of that is different now. It only computes.
 *
 * - Of the records that were read, those count whose key stands in the input of the action. When none does, all of them count.
 * - A field counts as it was read last, for whoever has seen both answers. So after a refusal it is enough to read again what has changed.
 *   Two steps of a workflow that read the same without the run changing anything in between have to have seen the same.
 * - Where nobody can say what a field of the package is in the answers, everything counts.
 */
import type { AskedObservation, Change, Counts, Observation } from '../contracts/index.ts'
import type { Json, JsonObject } from '../contracts/json.ts'
import { canonicalJson } from '../ledger/key.ts'
import { Eyes, Later } from './later.ts'
import { NamedValues, recordsIn, valuesNamed, without, type FoundRecord } from './records.ts'

export interface Seen {
  observation: AskedObservation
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

export const questionOf = ({ tool, input, forPerson, worksFor }: Pick<Observation, 'tool' | 'input' | 'forPerson' | 'worksFor'>): string => canonicalJson([tool.kind, tool.id, input, forPerson, ...(worksFor === undefined ? [] : [worksFor])])

/** `seen` is in the order in which it was read. */
export function whatCounts(seen: readonly Seen[], about: { object: string; input: JsonObject }, eyes: Eyes = new Eyes()): Rest[] {
  const again = new Later(eyes)
  const lastFirst = seen.toReversed().filter(({ observation }) => {
    const question = questionOf(observation)
    const isAskedAgain = again.has(observation, question)
    again.add(observation, [question])
    return !isAskedAgain
  })
  const units = keep(unitsOf(lastFirst, new NamedValues(about.input)), eyes)
  const elsewhere = fieldsElsewhere(units)
  const parts = new Map<Seen, Part[]>()
  const add = (one: Seen, part: Part) => {
    const known = parts.get(one)
    if (known) known.push(part)
    else parts.set(one, [part])
  }

  for (const unit of units) {
    const wanted = unit.shown[0]!.counts.fields
    if (wanted === null) addAll(unit, new Later(eyes), add)
    else addWanted(unit, wanted, elsewhere, new Later(eyes), add)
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
function keep(all: readonly Unit[], eyes: Eyes): Unit[] {
  const units = all.map((unit) => ({ ...unit, shown: countedIn(unit, eyes) }))
  const named = new Set(units.filter(({ isNamed }) => isNamed).map(({ object }) => object))
  return units.filter(({ object, isNamed, shown }) => shown.length > 0 && (isNamed === true || isNamed === null || !named.has(object)))
}

type Shown = Unit['shown'][number]

/** One that only holds the key of a record that the action names counts when nobody has seen it together with one that is about the object. */
function countedIn({ isNamed, shown }: Unit, eyes: Eyes): Shown[] {
  const about = shown.filter(({ counts }) => counts.isAboutIt)
  if (isNamed !== true || about.length === shown.length) return about
  if (about.length === 0) return shown
  const whoOf = ({ seen }: Shown) => eyes.of(seen.observation)
  const timeOf = ({ seen }: Shown) => Date.parse(seen.observation.at)
  const by = new Set(about.map(whoOf))
  // the last one comes first; whoever asks has seen all that was there before
  const [first, lastByWhoAsks] = [shown.indexOf(about.at(-1)!), shown.findIndex((one) => one.counts.isAboutIt && whoOf(one) === undefined)]
  const [from, to] = [timeOf(about.at(-1)!), timeOf(about[0]!)]
  return shown.filter((one, index) => {
    if (one.counts.isAboutIt) return true
    const [who, at] = [whoOf(one), timeOf(one)]
    const isTogether = by.has(who) || (who === undefined && index < first) || (lastByWhoAsks !== -1 && lastByWhoAsks < index)
    return !isTogether && !eyes.hasChanged(from, at) && !eyes.hasChanged(at, to)
  })
}

type Add = (seen: Seen, part: Part) => void

/** All fields: from the last answer all that it has, and from those before what the later ones do not show. */
function addAll({ record, shown }: Unit, later: Later, add: Add): void {
  for (const { seen, counts, found } of shown) {
    const names = found ? namesOf(found.rows) : []
    if (!later.has(seen.observation, null)) add(seen, { counts, record, fields: null, except: counts.except })
    else {
      const left = names.filter((name) => !later.has(seen.observation, name) && !counts.except.includes(name))
      if (left.length > 0) add(seen, { counts, record, fields: left, except: [] })
    }
    later.add(seen.observation, names)
  }
}

/** Whether another unit of the same object has a field. Only an answer without a record, or for one without a record, speaks for another one. */
type Elsewhere = (unit: Unit, name: string) => boolean

function fieldsElsewhere(units: readonly Unit[]): Elsewhere {
  const byObject = Map.groupBy(units, ({ object }) => object)
  const known = new Map<string, { inRecord: boolean; inQuestion: boolean }>()
  return ({ object, record }, name) => {
    const id = canonicalJson([object, name])
    let has = known.get(id)
    if (!has) {
      const those = byObject.get(object)!.filter(({ shown }) => shown.some(({ counts }) => !counts.missing.includes(name)))
      has = { inRecord: those.some((unit) => unit.record !== null), inQuestion: those.some((unit) => unit.record === null) }
      known.set(id, has)
    }
    return has.inQuestion || (record === null && has.inRecord)
  }
}

/** The fields that the package names, each from the last answer that can have it. */
function addWanted(unit: Unit, wanted: readonly string[], elsewhere: Elsewhere, later: Later, add: Add): void {
  const { record, shown } = unit
  const last: Shown[] = []
  const had = new Set<string>()
  for (const one of shown) {
    const { seen, counts } = one
    if (!later.has(seen.observation, null)) last.push(one)
    const has = wanted.filter((name) => !counts.missing.includes(name))
    const mine = has.filter((name) => !later.has(seen.observation, name))
    if (mine.length > 0) add(seen, { counts, record, fields: mine, except: [] })
    later.add(seen.observation, has)
    for (const name of has) had.add(name)
  }
  // another answer about the same object may have them, such as a balance that does not repeat the number of the account
  if (wanted.every((name) => had.has(name) || elsewhere(unit, name))) return
  for (const { seen, counts } of last) add(seen, { counts, record, fields: null, except: counts.except })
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
  const [before, after] = [recordsOf(answer), recordsOf(now ?? null)]
  for (const part of parts) for (const change of inPart(part, before, after)) changes.set(canonicalJson([change.record, change.field]), { observationId, ...change })
  return [...changes.values()]
}

/** The records of an answer, by each key only once: a list can have 10,000 of them, and each is a part of its own. */
interface Answer {
  whole: Json
  by: (key: readonly string[]) => Map<string, FoundRecord>
  /** Where a record stands among them, from 1. */
  placeOf: (key: readonly string[], record: string) => number
}
function recordsOf(whole: Json): Answer {
  const [records, places] = [new Map<string, Map<string, FoundRecord>>(), new Map<string, Map<string, number>>()]
  const by = (key: readonly string[]) => {
    const id = canonicalJson([...key])
    if (!records.has(id)) records.set(id, recordsIn(whole, key))
    return records.get(id)!
  }
  const placeOf = (key: readonly string[], record: string) => {
    const id = canonicalJson([...key])
    if (!places.has(id)) places.set(id, new Map([...by(key).keys()].map((one, index) => [one, index + 1])))
    return places.get(id)!.get(record)!
  }
  return { whole, by, placeOf }
}

function inPart({ counts, record, fields, except }: Part, before: Answer, now: Answer): Array<Omit<Change, 'observationId'>> {
  if (record === null) {
    if (fields) {
      return fields.flatMap((field) => {
        const [was, is] = [valuesNamed(before.whole, field), valuesNamed(now.whole, field)]
        return isSame(was, is) ? [] : [{ record, field, isGone: false, ...single('before', was), ...single('now', is) }]
      })
    }
    const [was, is] = [without(before.whole, except), without(now.whole, except)]
    if (isSame(was, is)) return []
    const both = [was, is].every((value) => typeof value === 'object' && value !== null && !Array.isArray(value)) ? ([was, is] as [JsonObject, JsonObject]) : null
    if (!both) return [{ record, field: null, isGone: false, before: was, now: is }]
    return namesOf(both).flatMap((field) => (isSame(both[0][field], both[1][field]) ? [] : [{ record, field, isGone: false, ...given('before', both[0][field]), ...given('now', both[1][field]) }]))
  }
  const [was, is] = [before.by(counts.key).get(record)!, now.by(counts.key).get(record)]
  const labelOf = () => (counts.isKeyPersonal ? `number ${before.placeOf(counts.key, record)} of ${before.by(counts.key).size}` : was.label)
  if (!is) return [{ record: labelOf(), field: null, isGone: true }]
  const names = fields ?? namesOf([...was.rows, ...is.rows]).filter((name) => !except.includes(name))
  if (isSame(inOrder(was.rows, names), inOrder(is.rows, names))) return []
  const changed = names.filter((field) => !counts.key.includes(field) && !isSame(columnOf(was.rows, field).sort(byText), columnOf(is.rows, field).sort(byText)))
  // the values of a join are the same ones, in other rows
  const label = labelOf()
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
