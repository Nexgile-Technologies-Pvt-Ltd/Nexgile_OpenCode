/**
 * On what an action rests, computed as one would write it down: each answer is compared with each other one. The Runtime goes through them once
 * (`../what-counts.ts`), because there can be 100,000, and has to say the same.
 */
import type { Counts, Json, JsonObject, Observation, SeenBy } from '../../contracts/index.ts'
import { canonicalJson } from '../../ledger/key.ts'
import { type FoundRecord, NamedValues, recordsIn } from '../records.ts'
import { questionOf, type Rest, type Seen } from '../what-counts.ts'

type Part = Rest['parts'][number]
/** The same record, or the same question, in one or several answers: the last one first. */
interface Unit {
  object: string
  record: string | null
  isNamed: boolean | null
  shown: Array<{ seen: Seen; counts: Counts; found: FoundRecord | null }>
}

/** Whether the later of two answers takes the place of the earlier one. */
type TakesPlace = (later: Pick<Observation, 'observationId' | 'at'>, earlier: Pick<Observation, 'observationId' | 'at'>) => boolean

const takesPlaceBy = (seenBy: SeenBy | undefined, own: readonly Date[]): TakesPlace => (later, earlier) => {
  const who = seenBy?.[later.observationId]
  return who === undefined || who === seenBy![earlier.observationId] || own.some((at) => at >= new Date(earlier.at) && at <= new Date(later.at))
}

/** `seen` is in the order in which it was read. */
export function whatCountsPlainly(seen: readonly Seen[], about: { object: string; input: JsonObject }, seenBy: SeenBy | undefined, own: readonly Date[]): Rest[] {
  const takesPlace = takesPlaceBy(seenBy, own)
  const isAfter = ({ observation: later }: Seen, { observation: earlier }: Seen) => takesPlace(later, earlier)
  const lastFirst = seen.filter((one, index) => !seen.slice(index + 1).some((later) => questionOf(later.observation) === questionOf(one.observation) && isAfter(later, one))).reverse()
  const wereTogether = (a: Seen, b: Seen) => (lastFirst.indexOf(a) < lastFirst.indexOf(b) ? isAfter(a, b) : isAfter(b, a))
  const units = keep(unitsOf(lastFirst, new NamedValues(about.input)), wereTogether)
  const parts = new Map<Seen, Part[]>()
  const add = (one: Seen, part: Part) => parts.set(one, [...(parts.get(one) ?? []), part])

  for (const unit of units) {
    const wanted = unit.shown[0]!.counts.fields
    if (wanted === null) addAll(unit, isAfter, add)
    else addWanted(unit, wanted, units, isAfter, add)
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

type Pairs = (a: Seen, b: Seen) => boolean

/** What is left of the units: an answer that says that it is about the object comes before one that only holds its key. */
function keep(all: readonly Unit[], wereTogether: Pairs): Unit[] {
  const units = all.map((unit) => ({ ...unit, shown: unit.shown.filter((one) => isAboutIt(one) || (unit.isNamed === true && !unit.shown.some((other) => isAboutIt(other) && wereTogether(other.seen, one.seen)))) }))
  const named = new Set(units.filter(({ isNamed }) => isNamed).map(({ object }) => object))
  return units.filter(({ object, isNamed, shown }) => shown.length > 0 && (isNamed === true || isNamed === null || !named.has(object)))
}
const isAboutIt = ({ counts }: { counts: Counts }): boolean => counts.isAboutIt

type Add = (seen: Seen, part: Part) => void

/** All fields: from the last answer all that it has, and from those before what the later ones do not show. */
function addAll({ record, shown }: Unit, isAfter: Pairs, add: Add): void {
  const namesOf = ({ found }: Unit['shown'][number]) => (found ? [...new Set(found.rows.flatMap((row) => Object.keys(row)))] : [])
  shown.forEach((one, index) => {
    const { seen, counts } = one
    const later = shown.slice(0, index).filter((other) => isAfter(other.seen, seen))
    if (later.length === 0) return add(seen, { counts, record, fields: null, except: counts.except })
    const covered = new Set(later.flatMap(namesOf))
    const left = namesOf(one).filter((name) => !covered.has(name) && !counts.except.includes(name))
    if (left.length > 0) add(seen, { counts, record, fields: left, except: [] })
  })
}

/** The fields that the package names, each from the last answer that can have it. */
function addWanted(unit: Unit, wanted: readonly string[], units: readonly Unit[], isAfter: Pairs, add: Add): void {
  const has = ({ counts }: Unit['shown'][number], name: string) => !counts.missing.includes(name)
  const laterThan = (one: Unit['shown'][number]) => unit.shown.slice(0, unit.shown.indexOf(one)).filter((other) => isAfter(other.seen, one.seen))
  for (const one of unit.shown) {
    const later = laterThan(one)
    const mine = wanted.filter((name) => has(one, name) && !later.some((other) => has(other, name)))
    if (mine.length > 0) add(one.seen, { counts: one.counts, record: unit.record, fields: mine, except: [] })
  }
  const left = wanted.filter((name) => !unit.shown.some((one) => has(one, name)))
  // another answer about the same object may have them, such as a balance that does not repeat the number of the account
  const others = units.filter((other) => other !== unit && other.object === unit.object && (other.record === null || unit.record === null))
  const isOpen = left.some((name) => !others.some((other) => other.shown.some(({ counts }) => !counts.missing.includes(name))))
  if (!isOpen) return
  for (const one of unit.shown) if (laterThan(one).length === 0) add(one.seen, { counts: one.counts, record: unit.record, fields: null, except: one.counts.except })
}
