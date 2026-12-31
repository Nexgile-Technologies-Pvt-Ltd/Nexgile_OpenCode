/**
 * How a real case becomes a test in Studio (QUA-3): somebody makes a draft, looks through it and says what would have been right, and a second
 * person agrees. docs/agents/case-tests.md is the page. What stood in the case before is in no answer: only what takes its place.
 */
import { type CaseTestDone, type CaseTestProblem, LONGEST_RIGHT, LONGEST_WHY_BACK, NO_TEST_OF, NOTES_OF_TEST, REPLACED_KINDS, type Right } from '@nexgile/agent-runtime/case-tests'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { CASE_TEST_STATES, type CaseTestRow, countCaseTests, getArea, getCaseSet, getCaseTest, listCaseTests, listRuns } from '@nexgile/agent-runtime/store'
import { CALLED_KINDS } from '@nexgile/agent-spec/others'
import { RECORDED_KINDS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { caseTestsAre } from '../case-tests-part.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, RunNames, runNames, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { mayGiveOut } from '../runs/case-tests-of.ts'
import { WORDS, wordsFor } from '../runs/others-data.ts'
import { packagesForTitles } from '../runs/workflow-titles.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const FEATURE = 'quality'
export const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
export const MAKERS = { kind: 'roles', roles: ['operator'], people: true } as const
const ON_A_PAGE = 50
/** Longer than this nobody marks something to replace it. */
export const LONGEST_MARK = 2_000

const params = z.object({ area: z.string(), test: z.uuid() })
/** The revision that the person has before them: when somebody else was faster, they are told. */
export const revision = z.number().int().min(1).max(1_000_000_000)
/** Without the sign 0 and half of a character, which PostgreSQL does not take. */
export const typed = (most: number) => z.string().trim().max(most, `is longer than ${most.toLocaleString('en')} characters`)

/** `kind`: this is made up, and stands in the place of something of this kind. */
const Text = z.array(z.object({ text: z.string(), kind: z.enum(REPLACED_KINDS).optional() }))
const Field = z.object({ name: Text, value: Text, /** As it stands in the test, when it is one short value that a person can type anew. */ plain: z.union([z.string(), z.number(), z.boolean()]).optional() })
const Named = z.object({ id: z.string(), title: z.string() })
export const Shown = z.object({
  workflow: Named,
  /** When the run begins in the test. The days of a case move together, so that the time between them stays. */
  at: z.string(),
  input: z.array(Field),
  files: z.array(z.object({ name: Text, /** Null: nobody could read anything in it. */ text: Text.nullable() })),
  /** What each system answered, in the order of time. `after`: so long after the beginning. */
  recorded: z.array(z.object({ kind: z.enum(RECORDED_KINDS), id: z.string(), title: z.string(), after: z.string().nullable(), asked: z.array(Field), gave: Text.nullable(), refused: z.string().nullable() })),
  /** What flows and agents of other packages answered. `takes`: only when it took more than a minute. */
  others: z.array(z.object({ package: z.string(), kind: z.enum(CALLED_KINDS), id: z.string(), takes: z.string().nullable(), asked: z.array(Field), gave: Text.nullable(), refused: z.string().nullable() })),
  documents: z.array(z.object({ connection: z.string(), title: Text, text: Text })),
  memory: z.array(z.object({ agent: z.string(), title: z.string(), about: Text.nullable(), text: Text })),
  kept: z.array(z.object({ name: z.string(), when: z.enum(['before', 'after']), value: Text })),
  answers: z.array(z.object({ step: z.string(), title: z.string(), by: z.string().nullable(), answer: z.enum(['yes', 'no', 'none']).nullable(), after: z.string().nullable(), value: Text.nullable(), reason: Text.nullable() })),
  /** What came from outside while a step waited for it. `isLate`: after its deadline, so it came in vain. */
  events: z.array(z.object({ step: z.string(), title: z.string(), after: z.string().nullable(), isLate: z.boolean(), brings: z.array(Field) })),
  end: z.object({ result: z.string().nullable(), state: z.string(), actions: z.array(z.object({ action: z.string(), title: z.string(), times: z.int(), fields: z.array(Field) })) }),
  /** In a set of tests: what people have written beside the run. */
  said: z.array(Text),
  /** How many different values were replaced, by their kind. */
  replaced: z.array(z.object({ kind: z.enum(REPLACED_KINDS), count: z.int() })),
  /** What a person can say would have been right: every end of the workflow, and the actions that it can do. */
  could: z.object({ results: z.array(z.string()), actions: z.array(Named) }),
})
const RightAnswer = z.object({
  asItWas: z.boolean(), text: z.string(), result: z.string().nullable(), actions: z.array(z.object({ action: z.string(), times: z.int(), at: z.int().nullable(), with: z.record(z.string(), z.unknown()) })), unasked: z.array(z.int()), judge: z.string().nullable(),
})

export const By = z.object({ by: ChangedBy, at: Time })
const Listed = {
  id: Id,
  run: Id,
  ...RunNames,
  package: z.string(),
  packageTitle: z.string().nullable(),
  /** Of the release with which the run worked. */
  version: z.string(),
  /** `asked`: a second person has to look. `agreed`: it is on its way. `sent`: Studio has it. */
  state: z.enum(CASE_TEST_STATES),
  made: By,
  asked: By.nullable(),
  returned: By.nullable(),
  agreed: By.nullable(),
  /** Why Studio does not have it yet, as a word: such as `away`, `stopped`, `studio_too_old` or `package_unknown`. */
  waits: z.string().nullable(),
  sentAt: Time.nullable(),
  /** The set with which it was made (EVA-6), and with which it is changed, agreed to and given out. Null: it goes alone. */
  set: z.object({ id: z.uuid(), name: z.string() }).nullable(),
}
const May = z.enum(['change', 'agree', 'return', 'withdraw'])

async function listed(runtime: Runtime, area: string, rows: readonly CaseTestRow[]): Promise<Array<z.input<z.ZodObject<typeof Listed>>>> {
  const [runs, names, packages, sets] = await Promise.all([
    rows.length === 0 ? [] : runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [...new Set(rows.map(({ runId }) => runId))], limit: rows.length }), 'case_tests.runs'),
    namesIn(runtime, area, rows.flatMap(({ madeBy, askedBy, returnedBy, agreedBy }) => [madeBy, askedBy, returnedBy, agreedBy].filter((one) => one !== null))),
    packagesForTitles(runtime, area),
    runtime.store.inArea(area, async (tx) => new Map((await Promise.all([...new Set(rows.flatMap(({ setId }) => (setId === null ? [] : [setId])))].map((id) => getCaseSet(tx, id)))).flatMap((set) => (set ? [[set.id, { id: set.id, name: set.name }] as const] : []))), 'case_tests.sets'),
  ])
  const by = (id: string | null, at: Date | null) => (id === null || at === null ? null : { by: { id, name: names.get(id) ?? null }, at })
  return rows.map((row) => ({
    id: row.id, run: row.runId, ...runNames(runs.find(({ id }) => id === row.runId)), package: row.package, packageTitle: packages.find(({ manifest }) => manifest.name === row.package)?.manifest.title ?? null, version: row.version, state: row.state,
    made: by(row.madeBy, row.madeAt)!, asked: by(row.askedBy, row.askedAt), returned: by(row.returnedBy, row.returnedAt), agreed: by(row.agreedBy, row.agreedAt), waits: row.state === 'agreed' ? row.problem : null, sentAt: row.sentAt, set: (row.setId === null ? null : sets.get(row.setId)) ?? null,
  }))
}

function mayWith(runtime: Runtime, area: string, row: CaseTestRow, caller: Caller): Array<z.infer<typeof May>> {
  if (!mayGiveOut(caller, area) || row.state === 'sent' || row.setId !== null) return []
  const [me, isOn] = [personOf(caller).id, runtime.caseTests.isOn(area)]
  return [
    ...(row.state === 'draft' && isOn ? ['change' as const] : []), ...(row.state === 'asked' && row.askedBy !== me && isOn ? ['agree' as const] : []), ...(row.state === 'asked' ? ['return' as const] : []), 'withdraw',
  ]
}

const noSuchTest = () => new HttpError('not_found', 'There is no such test in this area.')
export const NOT_YOURS = () => new HttpError('forbidden', 'Something in this case was read with the access of another person, or said in their conversation, so you may not read it, and nobody can give it out through you.', { reason: 'others_data' })

/** The test, for a person who may read what stands in it. */
async function readable(runtime: Runtime, area: string, id: string, caller: Caller): Promise<void> {
  const row = await runtime.store.inArea(area, (tx) => getCaseTest(tx, id), 'case_tests.get')
  if (!row) throw noSuchTest()
  if ((await wordsFor(runtime, area, row.runId, caller)) !== 'shown') throw NOT_YOURS()
}

const WHY_NOT: Readonly<Record<Extract<CaseTestProblem['problem'], 'off' | 'classed' | 'is_test' | 'nothing_there' | (typeof NO_TEST_OF)[number]>, string>> = {
  off: 'This area gives out no tests of its cases. A setting says so, or its Runtime knows no Studio.',
  classed: 'This case has a class whose texts stay in it, so nobody makes a test of it.',
  is_test: 'This run was a test itself.',
  nothing_there: 'This does not stand in the test, or only as something that is made up already.',
  not_over: 'This run goes on. A test can be made of it when it is over.',
  canceled: 'This run was ended by a person, so nobody knows what would have come out of it.',
  conversation: 'This was an answer in a conversation, and a test begins with a workflow.',
  asked: 'An agent of another package asked here. Make the test of the run that asked, with what came back.',
  no_workflow: 'The release of this run is not there any more, or it has no such workflow.',
  too_much: 'This case has more in it than one test can hold.',
}

/** Answers what the desk did, or throws why it did not. */
function done(result: CaseTestDone | CaseTestProblem, field = (name: string) => `right.${name}`): CaseTestDone {
  if (!('problem' in result)) return result
  switch (result.problem) {
    case 'gone':
      throw noSuchTest()
    case 'changed':
      throw new HttpError('conflict', 'Somebody has changed this test meanwhile. Read it again.', { reason: 'changed' })
    case 'own':
      throw new HttpError('forbidden', 'You asked for this second look yourself. Somebody else has to agree.', { reason: 'own' })
    case 'not_looked_at':
      throw new HttpError('unavailable', 'This text could not be looked through for the data of people, so nothing was done. Try again in a moment.', { headers: { 'retry-after': '15' }, reason: 'not_looked_at' })
    case 'not_usable':
      throw new HttpError('bad_request', 'What was said does not fit to this case.', { fields: [{ field: result.field === 'why' ? 'why' : field(result.field), message: result.message }] })
    case 'refused':
      throw new HttpError('conflict', `A rule of this area does not let it leave${result.by === null ? '' : `: “${result.by}”`}${result.reason === null ? '.' : ` says: ${result.reason}`}`, { reason: 'refused', ...saidBy(result) })
    case 'no_test':
      throw new HttpError('conflict', `This makes no test that a package can hold: ${result.message}`, { reason: 'no_test' })
    case 'still_there':
      throw new TypeError('the route answers this itself')
    default:
      throw new HttpError('conflict', WHY_NOT[result.problem], { reason: result.problem })
  }
}

/** For a page, which has its own words for the rest: which check it was, and what it said. A topic of harmful content has no name that a person knows. */
export function saidBy({ by, reason }: { by: string | null; reason: string | null }): { say?: string } {
  const said = [by?.startsWith('harm:') ? null : by, reason].filter((one) => one !== null)
  return said.length > 0 ? { say: said.join(': ') } : {}
}

const Step = z.object({ revision: z.int() })

export const caseTestRoutes = [
  route({
    id: 'case_tests.make',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/case-test',
    feature: FEATURE,
    who: MAKERS,
    summary: 'Makes a draft of a test out of a run that is over, with made-up data in the place of people, or finds the one that somebody has made of it. Nothing leaves the Runtime.',
    params: RunPath,
    body: z.strictObject({}),
    answer: z.object({ id: Id, revision: z.int() }),
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { run: runId }, request }) {
      if (!(await runtime.store.inArea(area, (tx) => isThere(tx, runId, caller, area), 'case_tests.run'))) throw noSuchRun()
      if ((await wordsFor(runtime, area, runId, caller)) !== 'shown') throw NOT_YOURS()
      return done(await runtime.caseTests.make(area, { runId, by: personOf(caller).id }, request.signal))
    },
  }),
  route({
    id: 'case_tests.list',
    method: 'GET',
    path: '/api/v1/areas/:area/case-tests',
    feature: FEATURE,
    who: READERS,
    summary: 'The tests that were made out of cases of this area, the newest first, 50 at a time, all or those of a state or a case: who made each one, who agreed to it, and whether Studio has it.',
    query: z.object({ state: z.enum(CASE_TEST_STATES).optional(), /** Part of the key of the case, or of what the run is about. */ search: Search.optional(), before: Cursor.refine(({ id }) => z.uuid().safeParse(id).success, 'is not one that a list has given').optional() }),
    answer: z.object({
      timeZone: z.string(),
      caseTests: z.enum(['on', 'off', 'no_studio']),
      tests: z.array(z.object(Listed)),
      next: z.string().nullable(),
      counts: z.object({ draft: z.int(), asked: z.int(), agreed: z.int(), sent: z.int() }),
    }),
    async handle({ runtime, area, query: { state, search, before } }) {
      // another copy of the Runtime may have switched it a moment ago
      await runtime.areaSettings.look()
      const { rows, counts, timeZone } = await runtime.store.inArea(area, async (tx) => ({
        timeZone: (await getArea(tx))!.timeZone,
        rows: await listCaseTests(tx, { isAlone: true, ...(state && { states: [state] }), ...(search && { search }), ...(before && { before: { madeAt: before.at, id: before.id } }), limit: ON_A_PAGE + 1 }), counts: await countCaseTests(tx),
      }), 'case_tests.list')
      const page = rows.slice(0, ON_A_PAGE)
      const last = page.at(-1)
      return { timeZone, caseTests: caseTestsAre(runtime, area), tests: await listed(runtime, area, page), next: last && rows.length > ON_A_PAGE ? cursorOf(last.madeAt, last.id) : null, counts }
    },
  }),
  route({
    id: 'case_tests.get',
    method: 'GET',
    path: '/api/v1/areas/:area/case-tests/:test',
    feature: FEATURE,
    who: READERS,
    summary: 'One test out of a case, with each made-up value marked, what a person said would have been right, and what the caller may do with it.',
    params,
    answer: z.object({
      ...Listed,
      timeZone: z.string(),
      revision: z.int(),
      may: z.array(May),
      /** `open` is null when this is not `shown`, and when the data of the case is deleted. */
      words: z.enum(WORDS),
      open: z.object({
        shown: Shown,
        /** What stood in the case and cannot stand in a test. */
        notes: z.array(z.enum(NOTES_OF_TEST)),
        /** Judges of the package that did not find the work of this run good. */
        judges: z.array(z.object({ judge: z.string(), title: z.string() })),
        right: RightAnswer.nullable(),
        /** Why it came back after the second look. */
        why: z.string().nullable(),
        /** A server of the company, or a rule of the area, wants that a person looks at it with care. */
        asks: z.array(z.object({ check: z.string(), reason: z.string().nullable() })),
        /** The file that goes to Studio, whole. Null: nobody has asked for a second look yet. */
        file: z.string().nullable(),
      }).nullable(),
    }),
    async handle({ runtime, area, caller, params: { test: id } }) {
      const { row, timeZone } = await runtime.store.inArea(area, async (tx) => ({ row: await getCaseTest(tx, id), timeZone: (await getArea(tx))!.timeZone }), 'case_tests.get')
      if (!row) throw noSuchTest()
      // another copy of the Runtime may have switched it a moment ago
      await runtime.areaSettings.look()
      const words = await wordsFor(runtime, area, row.runId, caller)
      const found = await runtime.caseTests.open(area, id)
      if (!found) throw noSuchTest()
      const { open } = found
      const right = open?.right
      return {
        ...(await listed(runtime, area, [found.row]))[0]!, timeZone, revision: found.row.revision, words, may: words === 'shown' ? mayWith(runtime, area, found.row, caller) : [],
        open: words === 'shown' && open ? {
          ...open,
          right: right ? { asItWas: right.isAsItWas, text: right.text, result: right.result ?? null, actions: right.actions.map(({ action, times, at, with: given }) => ({ action, times, at: at ?? null, with: given ?? {} })), unasked: right.unasked ?? [], judge: right.judge ?? null } : null,
        } : null,
      }
    },
  }),
  route({
    id: 'case_tests.replace',
    method: 'POST',
    path: '/api/v1/areas/:area/case-tests/:test/replace',
    feature: FEATURE,
    who: MAKERS,
    summary: 'Replaces something that a person has found in a draft by made-up data, in every place where it stands.',
    params,
    body: z.strictObject({ revision, text: typed(LONGEST_MARK).min(1, 'is empty') }),
    answer: Step,
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { test: id }, body: { revision: seen, text } }) {
      await readable(runtime, area, id, caller)
      return done(await runtime.caseTests.replace(area, { id, revision: seen }, text), () => 'text')
    },
  }),
  route({
    id: 'case_tests.ask',
    method: 'POST',
    path: '/api/v1/areas/:area/case-tests/:test/ask',
    feature: FEATURE,
    who: MAKERS,
    summary: 'Says what would have been right, and asks for the second look. With `left`, nothing was done: these texts still have the form of data of a person, and somebody has to replace them first.',
    params,
    body: z.strictObject({
      revision,
      right: z.strictObject({
        /** What came out was right, and has to come out again. */
        asItWas: z.boolean().default(false),
        text: typed(LONGEST_RIGHT).default(''),
        /** The result with which it would have ended. */
        result: Id.optional(),
        /** What would have been done, and how often. `at`: its place among the actions of the case, whose input it takes over but for `with`. */
        actions: z.array(z.strictObject({ action: Id, times: z.int().min(0).max(100), at: z.int().min(0).max(1_000).optional(), with: z.record(z.string().max(200), z.unknown()).optional() })).max(100).default([]),
        /** Places in the answers of people: there nobody would have been asked. */
        unasked: z.array(z.int().min(0).max(1_000)).max(100).default([]),
        judge: Id.optional(),
      }),
    }),
    answer: Step.extend({ left: z.array(z.string()) }),
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { test: id }, body: { revision: seen, right: { asItWas, result, judge, actions, ...rest } }, request }) {
      await readable(runtime, area, id, caller)
      const right: Right = { ...rest, isAsItWas: asItWas, ...(result !== undefined && { result }), ...(judge !== undefined && { judge }), actions: actions.map(({ action, times, at, with: given }) => ({ action, times, ...(at !== undefined && { at }), ...(given && { with: given as JsonObject }) })) }
      const result2 = await runtime.caseTests.ask(area, { id, revision: seen }, { right, by: personOf(caller).id }, request.signal)
      if ('problem' in result2 && result2.problem === 'still_there') return { revision: seen, left: result2.texts }
      return { ...done(result2), left: [] }
    },
  }),
  route({
    id: 'case_tests.return',
    method: 'POST',
    path: '/api/v1/areas/:area/case-tests/:test/return',
    feature: FEATURE,
    who: MAKERS,
    summary: 'Does not agree, and says why: it is a draft again. Whoever asked for the second look takes it back with it, and needs no reason.',
    params,
    body: z.strictObject({ revision, why: typed(LONGEST_WHY_BACK).default('') }),
    answer: Step,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { test: id }, body: { revision: seen, why } }) {
      await readable(runtime, area, id, caller)
      return done(await runtime.caseTests.giveBack(area, { id, revision: seen }, { why, by: personOf(caller).id }))
    },
  }),
  route({
    id: 'case_tests.agree',
    method: 'POST',
    path: '/api/v1/areas/:area/case-tests/:test/agree',
    feature: FEATURE,
    who: MAKERS,
    summary: 'The second yes, from somebody else than the one who asked. Now it goes to Studio, and the record keeps who gave it out and every word of it.',
    params,
    body: z.strictObject({ revision }),
    answer: Step,
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { test: id }, body: { revision: seen }, request }) {
      await readable(runtime, area, id, caller)
      return done(await runtime.caseTests.agree(area, { id, revision: seen }, { by: personOf(caller).id }, request.signal))
    },
  }),
  route({
    id: 'case_tests.withdraw',
    method: 'DELETE',
    path: '/api/v1/areas/:area/case-tests/:test',
    feature: FEATURE,
    who: MAKERS,
    summary: 'Deletes a test that Studio does not have yet. The case stays as it is.',
    params,
    query: z.object({ revision: z.coerce.number().pipe(revision) }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { test: id }, query: { revision: seen } }) {
      // the same request once more finds nothing, and that is well so
      if (await runtime.store.inArea(area, (tx) => getCaseTest(tx, id), 'case_tests.get')) await readable(runtime, area, id, caller)
      const problem = await runtime.caseTests.withdraw(area, { id, revision: seen }, { by: personOf(caller).id })
      if (problem) done(problem)
    },
  }),
]
