/**
 * Makes the tests of a set out of its runs (EVA-6, #2191). All of it happens in the memory of one program, and is written down in one piece at the end: a program that is killed in the middle has
 * left nothing behind, and the next one begins with the first run again. The reason is that no test is ready before the last run is read: the same person has the same made-up name in all of them, and
 * the dates of all move by the same days.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { randomUUID } from 'node:crypto'
import { type AgentPackage, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { STUDIO_LINK_LIMITS } from '@nexgile/agent-spec/studio-link'
import { type JsonObject, NotNow } from '../contracts/index.ts'
import { marksWithWords, whyNotGood } from '../quality/words.ts'
import { readCaseKey } from '../record/index.ts'
import { getRelease, getRun, isAway, isCaseHeld, isRunDeleted, type MadeCaseSet, type MadeRunOfSet, type ReplacedInSet, type SetRunSays } from '../store/index.ts'
import { type Body, closeBody } from './body.ts'
import { buildCase, canBeTest } from './build.ts'
import { canCover, touchedBy } from './cover.ts'
import { aboutCase, type CaseTestDeskOptions } from './desk.ts'
import { doublesIn, formOf } from './doubles.ts'
import { type Finder, strictFinder } from './finder.ts'
import { classedOf, leftIn, lookedAtByRules, titleOfCase } from './given-out.ts'
import { type CaseOfSet, type MadeUpCase, makeUpTogether, notesOf, piecesIn, type Right, testFile } from './made-up-case.ts'
import { madeUp } from './marks.ts'
import { PackageTexts } from './package-texts.ts'
import { seeCase, type SeenCase } from './seen.ts'

/** So many runs are read, and later so many tests looked at, at the same time. */
const AT_ONCE = 4
/** All cases of a set together hold no more than this: they are in memory at the same time. */
const MOST_BYTES = 96 * 1024 * 1024
/** What came out of the case is what has to come out again, until somebody says something else in Studio. */
export const AS_IT_CAME: Right = { isAsItWas: true, text: '', actions: [] }

export interface SetMakerOptions extends Pick<CaseTestDeskOptions, 'store' | 'keys' | 'record' | 'releases' | 'files' | 'content' | 'policyOf' | 'meanings' | 'classes'> {
  /** Something broke at this one run, and the others go on without it. */
  onError(error: unknown, run: { areaId: string; runId: string }): void
}
export interface MakingOfSet {
  areaId: string
  runs: readonly string[]
  /** It has failed before. A run that breaks it once more is left out, so that the others are not lost. */
  isLastTry: boolean
  /** So many are read. */
  onRead(count: number): void
  /** Does it again when only the database or a finder was away, and rejects when nobody may work here any more. */
  again<T>(work: () => Promise<T>): Promise<T>
}

interface ReadCase {
  run: string
  version: string
  at: Date
  ofSet: CaseOfSet
  touched: string[]
  says: SetRunSays
}
type Row = MadeRunOfSet
const rowOf = (run: string, more: Pick<Row, 'state'> & Partial<Row>): Row => ({ run, reason: null, test: null, sameAs: null, says: null, workflow: null, version: null, result: null, touched: [], notes: [], asks: false, body: null, ...more })

/** Lets whoever waits for this program go on. */
const pause = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve))

/** Each of these, a few at the same time, in the order in which they stand. */
async function eachOf<T>(all: readonly T[], work: (one: T, at: number) => Promise<void>): Promise<void> {
  const open = all.entries()
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => {
    for (const [at, one] of open) await work(one, at)
  }))
}

export async function makeSet(options: SetMakerOptions, making: MakingOfSet, signal: AbortSignal): Promise<MadeCaseSet> {
  const { runs, onRead } = making
  const packages = new PackagesOfSet(options, making)
  const [rows, cases] = [new Array<Row>(runs.length), [] as Array<ReadCase & { place: number }>]
  let [read, bytes] = [0, 0]
  await eachOf(runs, async (run, place) => {
    const found = await making.again(() => readCase(options, packages, making.areaId, run, signal)).catch((error: unknown) => {
      if (signal.aborted || !(error instanceof BrokenRun || (making.isLastTry && !isAway(error) && !NotNow.is(error)))) throw error
      options.onError(error instanceof BrokenRun ? error.cause : error, { areaId: making.areaId, runId: run })
      return { state: 'cannot', reason: 'broken' } as const
    })
    onRead(++read)
    if ('state' in found) return void (rows[place] = rowOf(run, found))
    bytes += found.bytes
    if (bytes <= MOST_BYTES) return void cases.push({ ...found, place })
    bytes -= found.bytes
    rows[place] = rowOf(run, { state: 'cannot', reason: 'no_room' })
  })
  cases.sort((a, b) => a.place - b.place)

  const made = await makeUpTogether(cases.map(({ ofSet }) => ofSet), { pause }, signal)
  const doubles = doublesIn(made.map((one, at) => one && { form: formOf(one), isBetter: cases[at]!.says !== 'open' }))
  const ids = new Set<string>()
  await eachOf(cases, async ({ run, place, version, ofSet, touched, says }, at) => {
    const one = made[at]
    const its = { workflow: ofSet.built.shape.workflow, version, result: ofSet.built.shape.expect.result ?? ofSet.built.shape.expect.state ?? null, touched, notes: one ? notesOf(ofSet.built, one, ofSet.pkg, ofSet.texts) : [...ofSet.built.notes] }
    const cannot = (reason: string): void => void (rows[place] = rowOf(run, { ...its, state: 'cannot', reason, touched: [] }))
    if (!one) return cannot('not_looked_at')
    const { of, otherwise } = doubles[at]!
    if (of !== null) return void (rows[place] = rowOf(run, { ...its, state: 'double', sameAs: cases[of]!.run, touched: [] }))
    // two of one set never have the same name
    let id = randomUUID()
    while (ids.has(id.slice(0, 8))) id = randomUUID()
    ids.add(id.slice(0, 8))
    if ((await making.again(() => leftIn(ofSet.texts, one, AS_IT_CAME, ofSet.find, signal))).length > 0) return cannot('still_there')
    const written = testFile(nameOfTest(id), `${titleOfCase(ofSet.pkg, its.workflow)}, ${place + 1}`, one, AS_IT_CAME)
    if (!written.ok) return cannot('no_test')
    if (Buffer.byteLength(written.text) > PACKAGE_LIMITS.fileBytes) return cannot('too_large')
    const checked = await making.again(() => lookedAtByRules(options, making.areaId, { runId: run, id }, { file: written.text, ...(one.data.said && { said: plainSaid(one) }) }, signal))
    if ('problem' in checked) return checked.problem === 'gone' || checked.problem === 'classed' ? void (rows[place] = rowOf(run, { state: 'left_out', reason: checked.problem === 'gone' ? 'deleted' : 'classed' })) : cannot(checked.problem)
    const body: Body = { made: one, notes: its.notes, judges: [], right: AS_IT_CAME, why: null, asks: checked.asks, file: written.text }
    const closed = await making.again(() => closeOne(options, making.areaId, { id, runId: run }, body))
    rows[place] = closed ? rowOf(run, { ...its, state: 'made', test: id, sameAs: otherwise === null ? null : cases[otherwise]!.run, says, asks: checked.asks.length > 0 || its.notes.includes('names_not_found'), body: closed }) : rowOf(run, { state: 'left_out', reason: 'deleted' })
    await pause()
  })
  const kept = cases.flatMap(({ place }, at) => (rows[place]!.state === 'made' ? [made[at]!] : []))
  const newest = cases.toSorted((a, b) => b.at.getTime() - a.at.getTime())[0]
  return {
    runs: rows, moved: movedIn(kept), replaced: replacedInAll(kept.map(({ data, state }) => ({ data, pieces: state.pieces }))),
    covered: (newest ? canCover(newest.ofSet.pkg, cases.map(({ ofSet }) => ofSet.built.shape.workflow)) : { rules: [], tools: [], results: [] }) as unknown as JsonObject,
  }
}

/** The name of its file in `tests/`. */
export const nameOfTest = (id: string): string => `case-${id.slice(0, 8)}`
export const plainSaid = ({ data: { said = [] }, state: { pieces } }: MadeUpCase): string[] => said.map((one) => madeUp(one, pieces) as string)
/** What goes to Studio beside the file. Null: nobody has written anything. */
export const noteOf = (made: MadeUpCase): string | null => plainSaid(made).join('\n').slice(0, STUDIO_LINK_LIMITS.noteChars).toWellFormed() || null

export async function closeOne({ store, keys }: Pick<SetMakerOptions, 'store' | 'keys'>, areaId: string, { id, runId }: { id: string; runId: string }, body: Body): Promise<Uint8Array | null> {
  const key = await store.inArea(areaId, async (tx) => {
    const run = await getRun(tx, runId)
    return run && readCaseKey(keys, tx, { areaId, caseId: run.caseId })
  }, 'case_sets.key')
  return key && closeBody(store, { areaId, runId }, id, key, body)
}

// --- Reading -----------------------------------------------------------------------------------------------------------------------------------

/** Something in this run breaks the program that reads it, today and tomorrow. */
class BrokenRun extends Error {}

/** Each release with its texts, once for all cases that ran with it. */
class PackagesOfSet {
  private readonly all = new Map<string, Promise<{ pkg: AgentPackage; texts: PackageTexts; find: Finder } | null>>()
  constructor(private readonly options: SetMakerOptions, private readonly making: MakingOfSet) {}

  of(digest: string): Promise<{ pkg: AgentPackage; texts: PackageTexts; find: Finder } | null> {
    const { releases, policyOf, meanings } = this.options
    const { areaId } = this.making
    let its = this.all.get(digest)
    if (!its) {
      its = (async () => {
        const pkg = await releases.load(areaId, digest)
        if (!pkg) return null
        const find = strictFinder(await policyOf(areaId, { release: digest }), meanings)
        return { pkg, texts: new PackageTexts(pkg), find: (value, signal) => this.making.again(() => find(value, signal)) }
      })()
      this.all.set(digest, its)
      // what was away can be there again
      its.catch(() => this.all.delete(digest))
    }
    return its
  }
}

async function readCase(options: SetMakerOptions, packages: PackagesOfSet, areaId: string, runId: string, signal: AbortSignal): Promise<(ReadCase & { bytes: number }) | Pick<Row, 'state' | 'reason'>> {
  const { store, keys, record, files, content } = options
  const gone = async () => ({ state: 'left_out', reason: (await classedOf(options, areaId, [runId])).has(runId) ? 'classed' : 'deleted' }) as const
  const found = await store.inArea(areaId, async (tx) => {
    const run = (await isRunDeleted(tx, runId)) ? null : await getRun(tx, runId)
    return run && { run, isHeld: await isCaseHeld(tx, run.caseId), release: await getRelease(tx, run.releaseId) }
  }, 'case_sets.run')
  if (!found) return gone()
  const { run, isHeld, release } = found
  if (isHeld) return { state: 'left_out', reason: 'held' }
  const never = canBeTest(run)
  if (never) return { state: 'cannot', reason: never }
  const its = release && (await packages.of(release.digest))
  if (!its) return { state: 'cannot', reason: 'no_workflow' }
  const seen = await seeCase({ store, record, files, content }, { areaId, runId }, signal)
  if (!seen) return gone()
  const { people, ...about } = await store.inArea(areaId, (tx) => aboutCase(tx, seen), 'case_sets.people')
  const marks = await marksWithWords({ store, keys }, areaId, [{ runId, caseId: run.caseId }], () => true)
  const notGood = await whyNotGood({ store, keys }, areaId, { runId, caseId: run.caseId, agent: null })
  try {
    const built = buildCase(its.pkg, seen, about)
    if ('problem' in built) return { state: 'cannot', reason: built.problem }
    // whoever says whether the end of the run was right has to know what was wrong with it
    const said = [...marks.flatMap(({ why }) => (why ? [why] : [])), ...notGood.map(({ title, reason }) => `The judge ‘${title}’ did not find it good: ${reason}`)]
    if (said.length > 0) built.data.said = said
    const bytes = Buffer.byteLength(JSON.stringify(built.data))
    // the file has more around it, never less
    if (bytes > PACKAGE_LIMITS.fileBytes) return { state: 'cannot', reason: 'too_large' }
    return { run: runId, version: release.version, at: seen.runs[0].startedAt, touched: touchedBy(its.pkg, seen, built.shape), says: saysOf(seen, marks), bytes, ofSet: { ...its, built, people, seen: withoutValues(seen) } }
  } catch (error) {
    throw new BrokenRun('This run cannot be read.', { cause: error })
  }
}

/** What a person has said about how it ended. A thumb down counts more than all others, because the test would hold what was wrong. */
function saysOf({ runs }: SeenCase, marks: ReadonlyArray<{ isGood: boolean }>): SetRunSays {
  if (marks.some(({ isGood }) => !isGood)) return 'wrong'
  if (runs.some(({ isTakenBack }) => isTakenBack)) return 'taken_back'
  const decided = runs.flatMap(({ asks }) => asks).filter(({ kind, end }) => kind === 'approval' && end === 'answered').flatMap(({ said }) => said)
  if (decided.some(({ wanted }) => wanted !== null)) return 'corrected'
  return marks.length > 0 || decided.length > 0 ? 'confirmed' : 'open'
}

/** Only what the dates and the names of all cases need of it: hundreds of them are in memory at the same time. */
const withoutValues = ({ key, package: name, releaseId, runs }: SeenCase): SeenCase => ({
  key, package: name, releaseId, files: new Map(),
  runs: runs.map((run) => ({ ...run, input: null, output: null, events: [], kept: [], done: [], steps: run.steps.filter(({ kind }) => kind === 'wait').map((step) => ({ ...step, input: null, output: null, problem: null })), asks: run.asks.map((ask) => ({ ...ask, said: [], answer: null })) })) as unknown as SeenCase['runs'],
})

// --- What came of all of them ----------------------------------------------------------------------------------------------------------------------

/** The days by which the dates of most cases moved. */
function movedIn(all: readonly MadeUpCase[]): number | null {
  const times = Map.groupBy(all.flatMap(({ state: { days } }) => (days ? [days] : [])), (days) => days)
  return [...times].sort(([, a], [, b]) => b.length - a.length)[0]?.[0] ?? null
}

/** Of each kind: so many values, in so many places, and two of those that stand there now, the most frequent kind first. */
export function replacedInAll(all: ReadonlyArray<{ data: MadeUpCase['data']; pieces: MadeUpCase['state']['pieces'] }>): ReplacedInSet[] {
  const kinds = new Map<string, { made: Map<string, number>; places: number }>()
  for (const { data, pieces } of all) {
    for (const [at, times] of piecesIn(data)) {
      const { kind, made } = pieces[at]!
      const of = kinds.get(kind) ?? { made: new Map<string, number>(), places: 0 }
      kinds.set(kind, of)
      of.places += times
      of.made.set(made, (of.made.get(made) ?? 0) + times)
    }
  }
  const shown = (made: ReadonlyMap<string, number>): string[] => [...made].sort(([a, times], [b, others]) => others - times || (a < b ? -1 : 1)).slice(0, 2).map(([one]) => (one.length > 60 ? `${startOf(one, 59)}…` : one))
  return [...kinds].map(([kind, { made, places }]) => ({ kind, values: made.size, places, made: shown(made) })).sort((a, b) => b.places - a.places || (a.kind < b.kind ? -1 : 1))
}
