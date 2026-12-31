/**
 * Many real cases become tests in one go (EVA-6, #2191): somebody chooses runs, sees how many of them can be tests, and a program makes these in the background. docs/agents/case-tests.md#many-at-once
 * is the page. The runs that can be chosen are those that the caller sees and may read. What stood in the cases before is in no answer: only what takes its place.
 */
import { type CaseSetDone, type CaseSetProblem, coveredBy, type CanCover, LONGEST_WHY_BACK, LOOK_AT, NOTES_OF_TEST, type RunsToMakeOf, SET_PLANS, type ToLookAt } from '@nexgile/agent-runtime/case-tests'
import {
  CASE_SET_STATES, CASE_TEST_STATES, type CaseSetRow, type CaseSetRunRow, getArea, listCaseSetRuns, listCaseSets, listRoundWorks, listRuns, MOST_IN_SET, SET_LEFT_OUT, SET_RUN_SAYS, SET_RUN_STATES,
} from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { caseTestsAre } from '../case-tests-part.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Name, RunNames, runNames, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { mayGiveOut } from '../runs/case-tests-of.ts'
import { SentFilter } from '../runs/finder.ts'
import { runsOf } from '../runs/may-see.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import { packagesForTitles, workflowTitles } from '../runs/workflow-titles.ts'
import { By, LONGEST_MARK, MAKERS, NOT_YOURS, READERS, revision, saidBy, Shown, typed } from './case-tests.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { ANY_WORK, Chosen, noSuchRound, OTHERS, reasonsFor, whichOf } from './quality-rounds.ts'

const FEATURE = 'quality'
const PATH = '/api/v1/areas/:area/case-sets'
const SETS_ON_A_PAGE = 50
/** Each run is looked at for what this caller may read of it. */
const RUNS_ON_A_PAGE = 50

const SetPath = z.object({ area: z.string(), set: z.uuid() })
const counted = <T extends string>(all: readonly T[]) => z.object(Object.fromEntries(all.map((one) => [one, z.int()])) as Record<T, z.ZodInt>)

const Which = {
  /** The fields of the filter, as `runs.list` takes them. */
  filter: SentFilter.optional(),
  /** The ids of runs, in place of a filter. */
  runs: z.array(Id).min(1).max(MOST_IN_SET).refine((runs) => new Set(runs).size === runs.length, 'names one of them twice').optional(),
  /** The runs of a round of judging, in place of a filter. `low`: only those that a judge did not find good. `reason`: only those of one line of `quality_rounds.reasons`. */
  round: z.strictObject({ id: z.uuid(), low: z.boolean().default(true), reason: z.string().refine((text) => text === OTHERS || ANY_WORK.test(text), 'is not one that the reasons have given').optional() }).optional(),
  /** A set is of one package. Without it, the one of which most of these runs are. */
  package: Id.optional(),
}
const oneWay = ({ filter, runs, round }: { filter?: unknown; runs?: unknown; round?: unknown }): boolean => [filter, runs, round].filter((one) => one !== undefined).length === 1
const ONE_WAY = { error: 'needs one of "filter", "runs" and "round"', path: ['filter'] }
/** Only a round of judging has reasons. */
const hasReasons = ({ plan, round }: { plan?: string; round?: unknown }): boolean => plan !== 'reasons' || round !== undefined
const HAS_REASONS = { error: '"reasons" is only for the runs of a round of judging', path: ['plan'] }

const LeftOut = counted(SET_LEFT_OUT).partial()
const Part = z.object({ all: z.int(), touched: z.int(), /** Those that no test touches. */ left: z.array(z.object({ id: z.string(), title: z.string() })) })
const ToLook = z.object({
  /** So many the caller has to look at before they ask or agree, and so many they have. */
  need: z.int(), done: z.int(),
  /** Which ones, by their id: those that a rule of the area names, those that they have opened, and others. */
  tests: z.array(z.uuid()),
  /** Those of them that they have opened. */
  seen: z.array(z.uuid()),
})
/** A program looks at none. */
const NOTHING_TO_LOOK_AT: ToLookAt = { need: 0, done: 0, tests: [], seen: [] }
const May = z.enum(['rename', 'change', 'agree', 'return', 'withdraw'])
const CaseSet = z.object({
  id: z.uuid(),
  name: z.string(),
  package: z.string(), packageTitle: z.string().nullable(),
  made: By,
  /** `making`: a program reads the runs, or waits because of `problem`. `draft`: its tests are there. `asked`: a second person has to look. `agreed`: it is on its way. `sent`: Studio has all of it. */
  state: z.enum(CASE_SET_STATES),
  revision: z.int(),
  /** Why it waits: `off`, `stopped`, `away`, `broken`, or on the way to Studio such as `studio_too_old`, `package_unknown` or `full`. */
  problem: z.string().nullable(),
  /** Then it is tried again. */
  nextAt: Time.nullable(),
  chosen: Chosen.omit({ agents: true }).extend({
    /** The round of judging out of which they were chosen, as it was called then. */
    round: z.object({ id: z.uuid(), name: z.string(), low: z.boolean(), byReason: z.boolean() }).nullable(),
  }),
  plan: z.enum(SET_PLANS),
  /** So many runs were found, of so many a test can be made, and so many were drawn. */
  found: z.int(), able: z.int(), runs: z.int(),
  leftOut: LeftOut,
  /** While it is made: so many are read. */
  read: z.int(),
  counts: counted(SET_RUN_STATES),
  /** What people have said about how the cases of its tests ended. */
  says: counted(SET_RUN_SAYS),
  /** Why the others are no tests. */
  reasons: z.record(z.string(), z.int()),
  /** By so many days the dates of most cases moved. Null: they stay, or it is not made yet. */
  moved: z.int().nullable(),
  /** So many different values of each kind became made-up ones, in so many places, and one or two of those that stand there now. */
  replaced: z.array(z.object({ kind: z.string(), values: z.int(), places: z.int(), made: z.array(z.string()) })),
  asked: By.nullable(), returned: By.nullable(), agreed: By.nullable(),
  sentAt: Time.nullable(),
  /** While it is on its way: so many of its tests Studio has already. */
  there: z.int(),
})

type ShownSet = z.input<typeof CaseSet>
type KeptChosen = ShownSet['chosen']
async function shownSets(runtime: Runtime, area: string, rows: readonly CaseSetRow[]): Promise<ShownSet[]> {
  const [names, packages] = await Promise.all([
    namesIn(runtime, area, rows.flatMap(({ madeBy, askedBy, returnedBy, agreedBy }) => [madeBy, askedBy, returnedBy, agreedBy].filter((one) => one !== null))), packagesForTitles(runtime, area),
  ])
  const by = (id: string | null, at: Date | null) => (id === null || at === null ? null : { by: { id, name: names.get(id) ?? null }, at })
  return rows.map(({ id, name, package: of, madeBy, madeAt, state, revision: seen, problem, nextAt, chosen, plan, found, able, runs, leftOut, read, counts, says, reasons, moved, replaced, askedBy, askedAt, returnedBy, returnedAt, agreedBy, agreedAt, sentAt, there }) => ({
    id, name, package: of, packageTitle: packages.find(({ manifest }) => manifest.name === of)?.manifest.title ?? null, made: by(madeBy, madeAt)!, state, revision: seen, problem, nextAt, chosen: chosen as unknown as KeptChosen, plan, found, able, runs, leftOut, read, counts,
    says, reasons, moved, replaced, asked: by(askedBy, askedAt), returned: by(returnedBy, returnedAt), agreed: by(agreedBy, agreedAt), sentAt, there,
  }))
}

function mayWith(runtime: Runtime, area: string, { state, askedBy }: CaseSetRow, caller: Caller): Array<z.infer<typeof May>> {
  if (!mayGiveOut(caller, area) || state === 'sent') return []
  const [me, isOn] = [personOf(caller).id, runtime.caseSets.isOn(area)]
  return [
    ...(state === 'making' || state === 'draft' ? ['rename' as const] : []), ...(state === 'draft' && isOn ? ['change' as const] : []), ...(state === 'asked' && askedBy !== me && isOn ? ['agree' as const] : []), ...(state === 'asked' ? ['return' as const] : []), 'withdraw',
  ]
}

const noSuchSet = () => new HttpError('not_found', 'There is no such set of tests in this area. Somebody may have deleted it.')
const mayReadOf = (runtime: Runtime, area: string, caller: Caller) => async (runIds: readonly string[]): Promise<ReadonlySet<string>> =>
  new Set([...(await wordsForAll(runtime, area, runIds, caller))].flatMap(([id, words]) => (words === 'shown' ? [id] : [])))

type Asked = z.output<z.ZodObject<typeof Which>>
/** Which runs somebody means, of those that they see, with the times as they are now. */
async function runsFor(runtime: Runtime, area: string, caller: Caller, { filter, runs, round, package: name }: Asked, most: number): Promise<{ asked: RunsToMakeOf; chosen: KeptChosen; kept: Record<string, string> | null }> {
  if (!round) {
    const { asked, chosen: { agents: _, ...chosen }, kept } = await whichOf(runtime, area, caller, { ...(filter && { filter }), ...(runs && { runs }), most })
    return { asked: { finder: asked.finder, ...(asked.runs && { runs: asked.runs }), package: name ?? null }, chosen: { ...chosen, round: null }, kept }
  }
  const row = await runtime.qualityRounds.get(area, round.id)
  if (!row) throw noSuchRound()
  const { groups, others } = await reasonsFor(runtime, area, round.id, caller)
  const reasons = new Map<string, string>()
  // the first reason of a run is the most frequent one
  for (const { shown: { id }, works } of groups) for (const { runId } of works) if (!reasons.has(runId)) reasons.set(runId, id)
  const [key, runId, agent] = round.reason?.split('~') ?? []
  const works = round.reason === OTHERS ? others : round.reason !== undefined ? (groups.find(({ shown, works: its }) => shown.judge.id === key && its.some((one) => one.runId === runId && one.agent === agent))?.works ?? [])
    : await runtime.store.inArea(area, (tx) => listRoundWorks(tx, round.id, { low: round.low }), 'case_sets.round')
  return {
    asked: { finder: runsOf(caller, area), runs: [...new Set(works.map((one) => one.runId))], package: name ?? null, reasons },
    chosen: { filter: null, searched: false, named: null, most, round: { id: row.id, name: row.name, low: round.low || round.reason !== undefined, byReason: round.reason !== undefined } }, kept: null,
  }
}

const NOT_DONE: Readonly<Record<Exclude<CaseSetProblem['problem'], 'gone' | 'look_first' | 'not_usable' | 'not_looked_at' | 'changed'>, string>> = {
  own: 'You asked for this second look yourself. Somebody else has to agree.',
  off: 'This area gives out no tests of its cases. A setting says so, or its Runtime knows no Studio.',
  nothing_there: 'This stands in none of these tests, or only as something that is made up already.',
  nothing_left: 'No test is left in this set.',
}
function done(result: CaseSetDone | CaseSetProblem, field: string): CaseSetDone {
  if (!('problem' in result)) return result
  switch (result.problem) {
    case 'gone': throw noSuchSet()
    case 'changed': throw new HttpError('conflict', 'Somebody has changed this set meanwhile. Read it again.', { reason: 'changed' })
    case 'not_usable': throw new HttpError('bad_request', 'This cannot be done.', { fields: [{ field, message: result.message }] })
    case 'look_first': throw new HttpError('conflict', `Look at ${result.look.need} of these tests first. You have looked at ${result.look.done}.`, { reason: 'look_first' })
    case 'not_looked_at': throw new HttpError('unavailable', 'This text could not be looked through for the data of people, so nothing was done. Try again in a moment.', { headers: { 'retry-after': '15' }, reason: 'not_looked_at' })
    default: throw new HttpError(result.problem === 'own' ? 'forbidden' : 'conflict', NOT_DONE[result.problem], { reason: result.problem })
  }
}

const Step = z.object({ revision: z.int() })
const RunInSet = z.object({
  run: Id,
  ...RunNames,
  /** `waits`: nobody has read it yet. `double`: the same came in as in another one, with other names, and the same came out. `cannot`: no test can be made of it. `left_out`: a person has taken it out, or its data is deleted. */
  state: z.enum(SET_RUN_STATES),
  /** Why it is no test. */
  reason: z.string().nullable(),
  test: z.uuid().nullable(),
  /** How the test itself stands. */
  testState: z.enum(CASE_TEST_STATES).nullable(),
  /** Of a double: the run that is a test. Of a test: a run of the set in which the same came in, and that ended in another way. */
  sameAs: z.object({ run: Id, ...RunNames }).nullable(),
  /** What a person has said about how it ended. `open`: nothing, so somebody looks at it in Studio. */
  says: z.enum(SET_RUN_SAYS).nullable(),
  workflow: Id.nullable(), workflowTitle: z.string().nullable(),
  /** Of the release with which it worked. */
  version: z.string().nullable(),
  /** How it ended. */
  result: z.string().nullable(),
  notes: z.array(z.enum(NOTES_OF_TEST)),
  /** A server of the company, or a rule of the area, wants that a person looks at it. */
  asks: z.boolean(),
  words: z.enum(WORDS),
})

async function shownRuns(runtime: Runtime, area: string, rows: readonly CaseSetRunRow[], caller: Caller, of: string): Promise<Array<z.input<typeof RunInSet>>> {
  const ids = [...new Set(rows.flatMap(({ run, sameAs }) => (sameAs === null ? [run] : [run, sameAs])))]
  const [runs, words, titles] = await Promise.all([
    ids.length === 0 ? [] : runtime.store.inArea(area, (tx) => listRuns(tx, { ids, limit: ids.length }), 'case_sets.names'), wordsForAll(runtime, area, rows.map(({ run }) => run), caller), workflowTitles(runtime, area),
  ])
  const byId = new Map(runs.map((run) => [run.id, run]))
  return rows.map(({ run, state, reason, test, testState, sameAs, says, workflow, version, result, notes, asks }) => ({
    run, ...runNames(byId.get(run)), state, reason, test, testState, sameAs: sameAs === null ? null : { run: sameAs, ...runNames(byId.get(sameAs)) }, says, workflow, workflowTitle: workflow === null ? null : titles(of, workflow), version, result,
    notes: notes as Array<(typeof NOTES_OF_TEST)[number]>, asks, words: words.get(run)!,
  }))
}

export const caseSetRoutes = [
  route({
    id: 'case_sets.look',
    method: 'POST',
    path: `${PATH}/look`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Of how many of these runs a test can be made, why not of the others, and how many each way of drawing them would take. Nothing is made.',
    body: z.strictObject(Which).refine(oneWay, ONE_WAY),
    answer: z.object({
      caseTests: z.enum(['on', 'off', 'no_studio']),
      found: z.int(), able: z.int(), leftOut: LeftOut,
      package: z.string().nullable(),
      /** The packages of these runs, those with the most runs first. A set is of one of them. */
      packages: z.array(z.object({ package: z.string(), title: z.string().nullable(), able: z.int() })),
      /** So many runs each way would take. `reasons` is only for a round of judging. */
      plans: counted(SET_PLANS),
      most: z.int(),
      /** The filter with its times as they are now, so that the same runs are meant later. */
      filter: z.record(z.string(), z.string()).nullable(),
      round: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    }),
    async handle({ runtime, area, caller, body, request }) {
      await runtime.areaSettings.look()
      const { asked, chosen, kept } = await runsFor(runtime, area, caller, body, MOST_IN_SET)
      const { found, able, leftOut, package: name, packages, plans } = await runtime.caseSets.look(area, asked, mayReadOf(runtime, area, caller), request.signal)
      const titles = await packagesForTitles(runtime, area)
      return {
        caseTests: caseTestsAre(runtime, area), found, able, leftOut, package: name, plans, most: MOST_IN_SET, filter: kept, round: chosen.round && { id: chosen.round.id, name: chosen.round.name },
        packages: packages.map((one) => ({ ...one, title: titles.find(({ manifest }) => manifest.name === one.package)?.manifest.title ?? null })),
      }
    },
  }),
  route({
    id: 'case_sets.make',
    method: 'POST',
    path: PATH,
    feature: FEATURE,
    who: MAKERS,
    summary: `Makes tests of up to ${MOST_IN_SET} runs in one go, with made-up data in the place of people: the same person has the same made-up name in all of them. It works in the background: ask \`case_sets.get\` until its state is not \`making\` any more. Nothing leaves the Runtime.`,
    body: z.strictObject({
      ...Which,
      /** Of whoever asks: the same one twice is one set. */
      id: z.uuid(),
      name: Name,
      plan: z.enum(SET_PLANS).default('lot'),
      /** So many runs at most. */
      most: z.int().min(1).max(MOST_IN_SET).default(MOST_IN_SET),
    }).refine(oneWay, ONE_WAY).refine(hasReasons, HAS_REASONS),
    answer: CaseSet,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { id, name, plan, most, ...which }, request }) {
      await runtime.areaSettings.look()
      const { asked, chosen } = await runsFor(runtime, area, caller, which, most)
      const found = await runtime.caseSets.make(area, asked, { id, name, by: personOf(caller).id, chosen: JSON.parse(JSON.stringify(chosen)), plan, most }, mayReadOf(runtime, area, caller), request.signal)
      switch (found.kind) {
        case 'off': throw new HttpError('conflict', NOT_DONE.off, { reason: 'off' })
        case 'nothing': throw new HttpError('conflict', 'Of none of these runs a test can be made.', { reason: 'nothing' })
        case 'taken': throw new HttpError('conflict', 'There is another set with this id already.', { reason: 'taken' })
        case 'started': case 'was_there': return (await shownSets(runtime, area, [found.set]))[0]!
      }
    },
  }),
  route({
    id: 'case_sets.list',
    method: 'GET',
    path: PATH,
    feature: FEATURE,
    who: READERS,
    summary: 'The sets of tests that were made out of runs of this area, the newest first, 50 at a time: all, those with this in their name, those of a state, or those out of a round of judging.',
    query: z.object({ search: Search.optional(), state: z.enum(CASE_SET_STATES).optional(), round: z.uuid().optional(), before: Cursor.refine(({ id }) => z.uuid().safeParse(id).success, 'is not one that a list has given').optional() }),
    answer: z.object({ timeZone: z.string(), caseTests: z.enum(['on', 'off', 'no_studio']), sets: z.array(CaseSet), next: z.string().nullable() }),
    async handle({ runtime, area, query: { search, state, round, before } }) {
      await runtime.areaSettings.look()
      const { rows, timeZone } = await runtime.store.inArea(area, async (tx) => ({
        timeZone: (await getArea(tx))!.timeZone, rows: await listCaseSets(tx, { search, ...(state && { states: [state] }), round, ...(before && { before: { madeAt: before.at, id: before.id } }), limit: SETS_ON_A_PAGE + 1 }),
      }), 'case_sets.list')
      const page = rows.slice(0, SETS_ON_A_PAGE)
      const last = page.at(-1)
      return { timeZone, caseTests: caseTestsAre(runtime, area), sets: await shownSets(runtime, area, page), next: last && rows.length > SETS_ON_A_PAGE ? cursorOf(last.madeAt, last.id) : null }
    },
  }),
  route({
    id: 'case_sets.get',
    method: 'GET',
    path: `${PATH}/:set`,
    feature: FEATURE,
    who: READERS,
    summary: `One set of tests out of runs: how far it is, what was replaced, what of the package its tests touch and what they do not, and what the caller may do with it. Before somebody asks for the second look, or agrees, they look at ${LOOK_AT} of its tests.`,
    params: SetPath,
    answer: z.object({
      set: CaseSet, timeZone: z.string(), may: z.array(May),
      look: ToLook,
      /** What of the package its tests touch. Null: it is not made yet. */
      covers: z.object({ rules: Part, tools: Part, results: Part }).nullable(),
      /** Why it came back after the second look, and at which test somebody wrote it. */
      why: z.object({ test: z.uuid(), text: z.string() }).nullable(),
    }),
    async handle({ runtime, area, caller, params: { set: id } }) {
      await runtime.areaSettings.look()
      const { row, made, timeZone } = await runtime.store.inArea(area, async (tx) => ({ timeZone: (await getArea(tx))!.timeZone, row: await runtime.caseSets.read(tx, id), made: await listCaseSetRuns(tx, id, { states: ['made'] }) }), 'case_sets.get')
      if (!row) throw noSuchSet()
      const mayRead = await mayReadOf(runtime, area, caller)(made.map(({ run }) => run))
      const [look, why] = await Promise.all([
        caller.kind === 'person' ? runtime.caseSets.lookOf(area, id, caller.id, mayRead) : NOTHING_TO_LOOK_AT,
        row.whyIn !== null && made.some(({ test, run }) => test === row.whyIn && mayRead.has(run)) ? runtime.caseSets.whyOf(area, id) : null,
      ])
      return {
        set: (await shownSets(runtime, area, [row]))[0]!, timeZone, may: mayWith(runtime, area, row, caller), look, why,
        covers: row.covered && coveredBy(row.covered as unknown as CanCover, new Set(made.flatMap(({ touched }) => touched))),
      }
    },
  }),
  route({
    id: 'case_sets.runs',
    method: 'GET',
    path: `${PATH}/:set/runs`,
    feature: FEATURE,
    who: READERS,
    summary: 'The runs of a set in the order in which they were drawn, 50 at a time: which became a test, which is a double of another one, and why no test was made of the others.',
    params: SetPath,
    query: z.object({
      state: z.enum(SET_RUN_STATES).optional(),
      says: z.enum(SET_RUN_SAYS).optional(),
      /** `next` of the page before. */
      after: z.coerce.number().int().min(0).max(MOST_IN_SET).default(0),
    }),
    answer: z.object({ runs: z.array(RunInSet), next: z.int().nullable() }),
    async handle({ runtime, area, caller, params: { set: id }, query: { state, says, after } }) {
      const { row, rows } = await runtime.store.inArea(area, async (tx) => ({ row: await runtime.caseSets.read(tx, id), rows: await listCaseSetRuns(tx, id, { ...(state && { states: [state] }), ...(says && { says: [says] }), after, limit: RUNS_ON_A_PAGE + 1 }) }), 'case_sets.runs')
      if (!row) throw noSuchSet()
      const page = rows.slice(0, RUNS_ON_A_PAGE)
      return { runs: await shownRuns(runtime, area, page, caller, row.package), next: rows.length > RUNS_ON_A_PAGE ? page.at(-1)!.place : null }
    },
  }),
  route({
    id: 'case_sets.open',
    method: 'POST',
    path: `${PATH}/:set/tests/:test/open`,
    feature: FEATURE,
    who: READERS,
    summary: 'One test of a set, with each made-up value marked. That the caller had it before them is written down: whoever asks for the second look, and whoever agrees, has looked at some of them.',
    params: SetPath.extend({ test: z.uuid() }),
    answer: z.object({
      row: RunInSet, timeZone: z.string(), revision: z.int(), may: z.array(May), look: ToLook,
      /** Null when the words of `row` are not `shown`, and when the data of the case is deleted. */
      open: z.object({
        shown: Shown,
        /** A server of the company, or a rule of the area, wants that a person looks at it with care. */
        asks: z.array(z.object({ check: z.string(), reason: z.string().nullable() })),
        /** Why the set came back after the second look, when somebody wrote it at this test. */
        why: z.string().nullable(),
        /** The file that goes to Studio, whole. */
        file: z.string().nullable(),
      }).nullable(),
    }),
    async handle({ runtime, area, caller, params: { set: id, test } }) {
      await runtime.areaSettings.look()
      const { row, its, timeZone } = await runtime.store.inArea(area, async (tx) => ({ timeZone: (await getArea(tx))!.timeZone, row: await runtime.caseSets.read(tx, id), its: await listCaseSetRuns(tx, id, { states: ['made'] }) }), 'case_sets.open')
      const one = its.find((of) => of.test === test)
      if (!row) throw noSuchSet()
      if (!one) throw new HttpError('not_found', 'This test is not in the set any more.', { reason: 'not_there' })
      const shown = (await shownRuns(runtime, area, [one], caller, row.package))[0]!
      const found = shown.words === 'shown' ? await runtime.caseSets.open(area, id, test, { by: caller.kind === 'person' ? caller.id : null }) : null
      const mayRead = await mayReadOf(runtime, area, caller)(its.map(({ run }) => run))
      return {
        row: shown, timeZone, revision: row.revision, may: mayWith(runtime, area, row, caller), look: caller.kind === 'person' ? await runtime.caseSets.lookOf(area, id, caller.id, mayRead) : NOTHING_TO_LOOK_AT,
        open: found?.open ? { shown: found.open.shown, asks: found.open.asks, why: found.open.why, file: found.open.file } : null,
      }
    },
  }),
  route({
    id: 'case_sets.replace',
    method: 'POST',
    path: `${PATH}/:set/replace`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Replaces something that a person has found in a test by made-up data, in every place of every test of the set where it stands.',
    params: SetPath,
    body: z.strictObject({ revision, text: typed(LONGEST_MARK).min(1, 'is empty') }),
    answer: Step,
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, params: { set: id }, body: { revision: seen, text }, request }) {
      return done(await runtime.caseSets.replace(area, { id, revision: seen }, text, request.signal), 'text')
    },
  }),
  route({
    id: 'case_sets.leave_out',
    method: 'POST',
    path: `${PATH}/:set/leave-out`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Takes tests out of a set. They are deleted, and their runs can be tests of another set.',
    params: SetPath,
    body: z.strictObject({ revision, tests: z.array(z.uuid()).min(1).max(MOST_IN_SET) }),
    answer: Step,
    errors: ['conflict'],
    async handle({ runtime, area, params: { set: id }, body: { revision: seen, tests } }) {
      return done(await runtime.caseSets.leaveOut(area, { id, revision: seen }, tests), 'tests')
    },
  }),
  route({
    id: 'case_sets.ask',
    method: 'POST',
    path: `${PATH}/:set/ask`,
    feature: FEATURE,
    who: MAKERS,
    summary: `Asks for the second look. Whoever asks has looked at ${LOOK_AT} of the tests, or at all when there are fewer, and at each that a rule of the area names.`,
    params: SetPath,
    body: z.strictObject({ revision }),
    answer: Step,
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { set: id }, body: { revision: seen }, request }) {
      return done(await runtime.caseSets.ask(area, { id, revision: seen }, { by: personOf(caller).id }, mayReadOf(runtime, area, caller), request.signal), 'name')
    },
  }),
  route({
    id: 'case_sets.return',
    method: 'POST',
    path: `${PATH}/:set/return`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Does not agree, and says why: the set is a draft again. `test`: the one at which it was seen. Whoever asked for the second look takes it back with it, and needs no reason.',
    params: SetPath,
    body: z.strictObject({ revision, why: typed(LONGEST_WHY_BACK).default(''), test: z.uuid().optional() }),
    answer: Step,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { set: id }, body: { revision: seen, why, test = null } }) {
      if (test !== null) {
        const [one] = await runtime.store.inArea(area, (tx) => listCaseSetRuns(tx, id, { tests: [test] }), 'case_sets.return')
        if (one && !(await mayReadOf(runtime, area, caller)([one.run])).has(one.run)) throw NOT_YOURS()
      }
      return done(await runtime.caseSets.giveBack(area, { id, revision: seen }, { why, test, by: personOf(caller).id }), 'why')
    },
  }),
  route({
    id: 'case_sets.agree',
    method: 'POST',
    path: `${PATH}/:set/agree`,
    feature: FEATURE,
    who: MAKERS,
    summary: `The second yes, from somebody else than the one who asked, who has looked at ${LOOK_AT} of the tests too. Now the set goes to Studio, and the record of each run keeps who gave its test out and every word of it.`,
    params: SetPath,
    body: z.strictObject({ revision }),
    answer: Step,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { set: id }, body: { revision: seen } }) {
      return done(await runtime.caseSets.agree(area, { id, revision: seen }, { by: personOf(caller).id }, mayReadOf(runtime, area, caller)), 'revision')
    },
  }),
  route({
    id: 'case_sets.change',
    method: 'PATCH',
    path: `${PATH}/:set`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Gives a set another name, as long as nobody was asked to look at it. `was`: the name that the caller has seen. When somebody else has changed it since, nothing is overwritten.',
    params: SetPath,
    body: z.strictObject({ name: Name, was: z.string().max(200) }),
    answer: CaseSet,
    errors: ['conflict'],
    async handle({ runtime, area, params: { set: id }, body }) {
      const became = await runtime.caseSets.rename(area, id, body)
      const now = await runtime.caseSets.get(area, id)
      if (became === 'gone' || !now) throw noSuchSet()
      if (became === 'changed' && now.name !== body.name) throw new HttpError('conflict', now.name === body.was ? 'Somebody was asked to look at this set, so its name stays.' : `Somebody has changed this name in the meantime. It is "${now.name}" now.`, { reason: now.name === body.was ? 'changed' : 'changed_meanwhile' })
      return (await shownSets(runtime, area, [now]))[0]!
    },
  }),
  route({
    id: 'case_sets.delete',
    method: 'DELETE',
    path: `${PATH}/:set`,
    feature: FEATURE,
    who: MAKERS,
    summary: 'Deletes a set that Studio does not have yet, with its tests. The cases stay as they are.',
    params: SetPath,
    query: z.object({ revision: z.coerce.number().pipe(revision) }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { set: id }, query: { revision: seen } }) {
      const problem = await runtime.caseSets.withdraw(area, { id, revision: seen }, { by: personOf(caller).id })
      if (problem) done(problem, 'revision')
    },
  }),
]
