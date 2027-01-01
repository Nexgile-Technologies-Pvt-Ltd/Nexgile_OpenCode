/**
 * The test of a real case with made-up data in it (QUA-3): how far its dates move, what belongs to a person of the case, and the file that comes
 * out of it. What stands between the two is the draft that a person looks through: the shape, the data with its marks, and what is behind each mark.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { writeFile } from '@nexgile/agent-spec/files'
import { languageOf } from '@nexgile/agent-spec/judges'
import { type AgentPackage, PACKAGE_LIMITS, type PackageTest, type RecordedKind } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { type BuiltCase, type CaseData, type CaseShape, FILE, type NoteOfTest } from './build.ts'
import { type DatesOfCase, datesIn, type Day, dayNumber, daysToMove, moveTogether, type Order, orderIn } from './dates.ts'
import { type Finder, NotLookedAt } from './finder.ts'
import { madeUp, mapTexts, partsOf } from './marks.ts'
import { PackageTexts } from './package-texts.ts'
import { CaseReplacer, type Known, type Looked, type ReplacerState, replaceTogether } from './replace.ts'
import type { SeenCase } from './seen.ts'
import { SharedValues } from './shared.ts'

const DAY_MS = 86_400_000
/** A date so long ago is a birthday, and lies on no side of anything. */
const YEARS_OF_A_CASE = 15

export interface MadeUpCase {
  shape: CaseShape
  /** With marks. */
  data: CaseData
  state: ReplacerState
}

export interface MakeUpOptions {
  find: Finder
  /** People of the company whose names can stand in the case. */
  people: readonly Known[]
  random?: () => number
}

/** What the dates of a case have to keep, and how they are written in it. */
interface DatesKept {
  near: Day
  order: Order
  language: string | null
  dates: DatesOfCase
  /** Where the documents of the package leave no room. */
  withoutDocuments: DatesOfCase
}
function datesKept(texts: PackageTexts, pkg: AgentPackage, seen: SeenCase, { shape, data }: BuiltCase): DatesKept {
  const began = seen.runs[0].startedAt
  const near: Day = { y: began.getUTCFullYear(), m: began.getUTCMonth() + 1, d: began.getUTCDate() }
  const timeZone = Object.hasOwn(pkg.workflows, shape.workflow) ? pkg.workflows[shape.workflow]!.time_zone : 'UTC'
  const written: string[] = []
  mapTexts(data, (text) => (written.push(text), text))
  const order = orderIn(written) ?? (US_ZONE.test(timeZone) ? 'month_first' : 'day_first')

  const oldest = dayNumber({ ...near, y: near.y - YEARS_OF_A_CASE })
  const dates = written.flatMap((text) => datesIn(text, { order, near }).map(({ day, isMonth, isYear }) => ({ number: dayNumber(day), isMonth: isMonth ?? isYear ?? false }))).filter(({ number }) => number > oldest)
  const [months, days] = [true, false].map((which) => dates.filter(({ isMonth }) => isMonth === which).map(({ number }) => number)) as [number[], number[]]
  const moments = seen.runs.flatMap(({ startedAt, asks, steps }) => [startedAt, ...asks.flatMap(({ askedAt, endedAt }) => (endedAt ? [askedAt, endedAt] : [askedAt])), ...steps.flatMap(({ kind, startedAt: from, endedAt }) => (kind !== 'wait' ? [] : endedAt ? [from, endedAt] : [from]))])
  const named = texts.days(order, near)
  const all = { days, months, countsInMonths: texts.countsInMonths, moments, timeZone }
  return { near, order, language: languageOf(written.join('\n')), dates: { ...all, fixed: named.all }, withoutDocuments: { ...all, fixed: named.withoutDocuments } }
}

const madeOf = ({ shape }: BuiltCase, { runs }: SeenCase, replacer: CaseReplacer, marked: Json): MadeUpCase =>
  ({ shape: { ...shape, at: new Date(runs[0].startedAt.getTime() + (replacer.state.days ?? 0) * DAY_MS).toISOString() }, data: marked as CaseData, state: replacer.state })

export async function makeUp(pkg: AgentPackage, seen: SeenCase, built: BuiltCase, { find, people, random = Math.random }: MakeUpOptions, signal?: AbortSignal): Promise<MadeUpCase> {
  const texts = new PackageTexts(pkg)
  const { near, order, language, dates, withoutDocuments } = datesKept(texts, pkg, seen, built)
  // the day on which a document of the package begins to hold matters less than that the dates move
  const days = daysToMove({ ...dates, random }) ?? daysToMove({ ...withoutDocuments, random })
  const replacer = new CaseReplacer({ find, isInPackage: texts.has, isWordOfPackage: texts.hasWord, days, order, near, language })
  return madeOf(built, seen, replacer, await replacer.replace(built.data, [...people, ...knownOf(seen)], signal))
}

/** Two letters or more of a script that has no capitals: Arabic, Hebrew, Chinese, Japanese, Korean, Thai, those of India. The checks know a name by its capital letters, and find none in them. */
const WITHOUT_CAPITALS = /\p{Lo}[\p{Lo}\p{M}]/u

/** What a person reads about the test. In a script without capitals the names of people may still stand there, unless the package itself says these words. */
export function notesOf({ notes }: BuiltCase, { data }: MadeUpCase, pkg: AgentPackage, texts: Pick<PackageTexts, 'has'> = new PackageTexts(pkg)): NoteOfTest[] {
  let isOpen = false
  mapTexts(data, (text, _fields, isKey) => {
    isOpen ||= partsOf(text).some((part) => typeof part === 'string' && WITHOUT_CAPITALS.test(part) && !texts.has(isKey ? text : part))
    return text
  })
  return isOpen ? [...notes, 'names_not_found'] : [...notes]
}

export interface CaseOfSet {
  pkg: AgentPackage
  /** Of the package. Cases of one release share it. */
  texts: PackageTexts
  seen: SeenCase
  built: BuiltCase
  find: Finder
  people: readonly Known[]
}
/** So many cases are looked through at once. */
const LOOKED_AT_ONCE = 4

/**
 * The cases of one set (EVA-6), with the same made-up value for the same real one in all of them, their numbers in one order, and their dates moved by the same days wherever the package lets them.
 * Null in the place of a case: something in it could not be looked through, and nothing of it is given out. `pause` lets others work between two cases.
 */
export async function makeUpTogether(cases: readonly CaseOfSet[], { random = Math.random, pause }: { random?: () => number; pause?: () => Promise<void> } = {}, signal?: AbortSignal): Promise<Array<MadeUpCase | null>> {
  const shared = new SharedValues()
  const kept: DatesKept[] = []
  for (const { texts, pkg, seen, built } of cases) {
    kept.push(datesKept(texts, pkg, seen, built))
    await pause?.()
  }
  const together = moveTogether(kept.map(({ dates }) => dates), random)
  const others = moveTogether(kept.map(({ withoutDocuments }) => withoutDocuments), random)
  const replacers = cases.map(({ texts, find }, at) => {
    const { near, order, language } = kept[at]!
    return new CaseReplacer({ find, isInPackage: texts.has, isWordOfPackage: texts.hasWord, days: together[at] ?? others[at]!, order, near, language, shared })
  })
  const looked: Array<Looked | null> = cases.map(() => null)
  const open = cases.entries()
  await Promise.all(Array.from({ length: LOOKED_AT_ONCE }, async () => {
    for (const [at, { built, people, seen }] of open) {
      try {
        looked[at] = await replacers[at]!.look(built.data, [...people, ...knownOf(seen)], null, signal)
      } catch (error) {
        if (!(error instanceof NotLookedAt)) throw error
      }
      await pause?.()
    }
  }))
  const able = looked.flatMap((one, at) => (one ? [{ at, replacer: replacers[at]!, looked: one }] : []))
  const marked = await replaceTogether(able, shared, pause)
  const out: Array<MadeUpCase | null> = cases.map(() => null)
  for (const [index, { at, replacer }] of able.entries()) out[at] = madeOf(cases[at]!.built, cases[at]!.seen, replacer, marked[index]!)
  return out
}
const US_ZONE = /^(?:US\/|America\/(?:New_York|Detroit|Kentucky\/|Indiana\/|Indianapolis|Louisville|Chicago|Menominee|North_Dakota\/|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Nome)|Pacific\/Honolulu)/

/** The draft as it is changed further: with the same made-up value for what it knows already. */
export const replacerOf = (pkg: AgentPackage, state: ReplacerState, find: Finder, { texts = new PackageTexts(pkg), shared }: { texts?: PackageTexts; shared?: SharedValues } = {}): CaseReplacer =>
  new CaseReplacer({ ...state, find, isInPackage: texts.has, isWordOfPackage: texts.hasWord, shared })

/** The number of the case itself is one of a real one, whatever stands around it. */
const knownOf = ({ key, runs }: SeenCase): Known[] => [{ kind: key.includes('@') ? 'email' : 'id', value: key }, ...runs.map(({ id }): Known => ({ kind: 'id', value: id }))]

/** What a person says about the case: what would have been right. */
export interface Right {
  /** What came out was right, and has to come out again. */
  isAsItWas: boolean
  /** In their words. */
  text: string
  /** The result of the `end` that would have been right. */
  result?: string
  /** Each action that would have been right, and how often. `at`: its place among those that were done, whose input it had but for `with`. */
  actions: Array<{ action: string; times: number; at?: number; with?: JsonObject }>
  /** Places in the answers of people: nobody would have been asked there. */
  unasked?: number[]
  /** The judge that found something wrong. */
  judge?: string
}

/**
 * The case with what a person says about it. They type while they see made-up data, and may still know the real one: that is replaced here too, and
 * also in the case itself when nobody had found it there.
 */
export async function withRight(pkg: AgentPackage, made: MadeUpCase, right: Right, find: Finder, signal?: AbortSignal): Promise<[MadeUpCase, Right]> {
  const replacer = replacerOf(pkg, made.state, find)
  const typed = (await replacer.typed({ text: right.text, actions: right.actions.map(({ with: given = {} }) => given) }, signal)) as { text: string; actions: JsonObject[] }
  return [{ ...made, data: replacer.lookAgain(made.data) as CaseData, state: replacer.state }, { ...right, text: typed.text, actions: right.actions.map((one, at) => ({ ...one, with: typed.actions[at]! })) }]
}

export type WrittenTest = { ok: true; test: PackageTest; text: string } | { ok: false; problem: string }

/** The file of the test. `right`: with marks, like the data. `judgedAt`: the step at which its judge looks. */
export function testFile(id: string, title: string, { shape, data, state }: MadeUpCase, right: Right, judgedAt?: string): WrittenTest {
  const test = testOf(id, title, { shape, data: madeUp(data, state.pieces) as CaseData }, { ...right, text: madeUp(right.text, state.pieces) as string, actions: right.actions.map((one) => ({ ...one, ...(one.with && { with: madeUp(one.with, state.pieces) as JsonObject }) })) }, judgedAt)
  const written = writeFile('tests', id, test)
  return written.ok ? { ok: true, test, text: `# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.\n${written.text}` } : { ok: false, problem: written.problems[0]!.message }
}

/** The same case as it came out, for a try in this Runtime: nobody writes a file of it. */
export const testOfCase = ({ shape, data, state }: MadeUpCase): PackageTest => testOf('case', 'A case', { shape, data: madeUp(data, state.pieces) as CaseData }, { isAsItWas: true, text: '', actions: [] })

function testOf(id: string, title: string, { shape, data }: Pick<MadeUpCase, 'shape' | 'data'>, right: Right, judgedAt?: string): PackageTest {
  const list = <T>(of: T[]): T[] | undefined => (of.length > 0 ? of : undefined)
  const files = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(files)
    if (typeof value !== 'object' || value === null) return value
    if (typeof value[FILE] === 'string') return { name: `${startOf(value[FILE].replace(/\s+/g, ' '), PACKAGE_LIMITS.title - 20)}${String(value.ending)}`, ...(typeof value.text === 'string' && value.text.trim() !== '' && { text: value.text }) }
    return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, files(one)]))
  }
  const start = Object.fromEntries(shape.start.map(({ connection, documents }, at) => [connection, documents.map(({ version, owner }, index) => {
    const { until, for: holdsFor, ...document } = data.start[at]![index]!
    return { ...document, ...(version !== undefined && { version }), ...(owner !== undefined && { approved: { owner, ...(until !== undefined && { until }), ...(holdsFor !== undefined && { for: holdsFor }) } }) }
  })]))
  const were = shape.expect.actions.map((one, at) => ({ ...one, ...data.expect.actions[at] }))
  // what must not happen must not happen with any input
  const actions = right.isAsItWas ? were : right.actions.map(({ action, times, at, with: given }) => {
    const all = { ...(at === undefined ? {} : were[at]?.with), ...given }
    return { action, times, ...(times > 0 && Object.keys(all).length > 0 && { with: all }) }
  })
  // when it ended as it should, only its words were wrong, and only a model can look at those
  const isSaid = right.isAsItWas || right.text === '' || right.judge !== undefined || right.result !== shape.expect.result || canonicalJson(actions) !== canonicalJson(were)
  const result = right.isAsItWas ? shape.expect.result : right.result
  const state = result === undefined ? (right.isAsItWas ? shape.expect.state : undefined) : 'done'
  const value = {
    id, title: startOf(title, PACKAGE_LIMITS.title), ...(right.text !== '' && { description: startOf(right.text, PACKAGE_LIMITS.description) }), workflow: shape.workflow, at: shape.at.replace(/\.\d+Z$/, 'Z'),
    person: shape.person ? { account: 'person', roles: list(shape.person.roles) } : undefined,
    start: Object.keys(start).length > 0 ? start : undefined,
    memory: list(shape.memory.map(({ agent }, at) => ({ agent, ...data.memory[at]! }))),
    kept: list(shape.kept.map((one, at) => ({ ...one, ...keptAs(data.kept[at]!) }))),
    input: files(data.input),
    answers: list(shape.answers.flatMap((one, at) => {
      const { value, reason } = data.answers[at]!
      return !right.isAsItWas && right.unasked?.includes(at) ? [] : [{ ...one, value: value === undefined ? undefined : files(value), reason }]
    })),
    events: list((shape.events ?? []).map(({ step, after }, at) => {
      const { brings } = data.events![at]!
      return { step, brings: brings && files(brings), after }
    })),
    recorded: list(shape.recorded.map(({ kind, id: what, code, after }, at) => {
      const { with: asked, gave, message } = data.recorded[at]!
      return { [kind satisfies RecordedKind]: what, with: asked, ...(gave !== undefined && { gave }), ...(code !== undefined && { refused: { code, message } }), after }
    })),
    others: list((shape.others ?? []).map(({ package: name, kind, id: what, code, takes }, at) => {
      const { with: asked, gave, message } = data.others![at]!
      return { package: name, [kind]: what, with: asked, gave: gave === undefined ? undefined : files(gave), ...(code !== undefined && { refused: { code, message } }), takes }
    })),
    expect: {
      result, state, actions: list(actions),
      // whatever a test does not name may not change, so it says what this case has kept
      kept: list(shape.expect.kept.map((one, at) => ({ ...one, ...keptAs(data.expect.kept[at]!) }))),
      judge: isSaid ? undefined : [startOf(`A person has said what would have been right in this case: “${right.text}” Is that what came out of it?`, PACKAGE_LIMITS.reason)],
      judges: list([...(right.judge === undefined ? [] : [{ judge: right.judge, of: judgedAt }]), ...(shape.expect.judges ?? []).filter(({ judge }) => judge !== right.judge)]),
    },
  }
  return withoutNothing(value) as PackageTest
}

const keptAs = ({ key, ...named }: CaseData['expect']['kept'][number]) => ({ ...(key !== undefined && { key }), ...Object.fromEntries(Object.entries(named).map(([way, one]) => [way, Object.values(one)[0]])) })

/** Without the fields that hold nothing. */
const withoutNothing = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(withoutNothing) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).flatMap(([name, one]) => (one === undefined ? [] : [[name, withoutNothing(one)]]))) : value

/** How often each made-up value stands in this draft. One that a person has replaced by another one stands there no more. */
export function piecesIn(value: Json): Map<number, number> {
  const used = new Map<number, number>()
  mapTexts(value, (text) => {
    for (const part of partsOf(text)) if (typeof part === 'number') used.set(part, (used.get(part) ?? 0) + 1)
    return text
  })
  return used
}
