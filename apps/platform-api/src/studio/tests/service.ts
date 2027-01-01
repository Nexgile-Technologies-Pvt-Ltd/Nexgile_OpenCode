/**
 * The tests of a project of Studio (EVL-4, docs/agents/test-sets.md): what a set, a file of settled cases, a decision and a lock do.
 *
 * Who may only edit never gets a locked case: `withLocked` comes from the role (`readsLocked`), and every answer that holds cases takes
 * it. They hear how many there are and how many pass.
 *
 * A change writes its audit row in its own transaction. No audit row and no log line holds a word of a case.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_TESTS_LIMITS as L, type StudioCaseDecide, type StudioCasesLock, type StudioCasesLocked, type StudioPastKept, type StudioPastLook, type StudioPastLooked, type StudioTestCase, type StudioTestCases, type StudioTestFiles, type StudioTested, type StudioTests,
  type StudioSetTests, type StudioSetWithRelease, type StudioTestSet, type StudioTestSetCreate, type StudioTestSetUpdate, type StudioTestsMade,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import type { RowOfRelease } from '../releases/rows.ts'
import { lastPublished, lastReport } from '../releases/store.ts'
import type { SetOfRelease } from './release-cases.ts'
import { countRuns, runsWithTests } from './runs/store.ts'
import { isCorrected } from './runs/tasks.ts'
import { wordsOf } from './search.ts'
import { addSaid, changeSet, countCases, countSets, countWithWords, decideCase, deciders, deleteSet, differentAnswers, holdCases, insertCases, insertSet, isDecider, lastTestsOf, listCases, listSets, lockCases, lockShare, readyCases, storedBytes, type CaseRow, type NewCase, type ReadyRow, type SetRow } from './store.ts'
import type { KeptCase, Now, Past, ReadyCase, TestsResult, TestsTask, Texts } from './tasks.ts'
import { runTests } from './run.ts'
import { knownSet, oneSet, record, refuse, setJson, textsOf, tooLarge, withoutTests } from './shared.ts'

type Person = StudioActor & { userId: string }
type Fields = Record<string, unknown>

// ── the page ─────────────────────────────────────────────────────────────────

export async function testsOf(tx: OrgTx, projectId: string, withLocked: boolean): Promise<StudioTests> {
  const project = await openProject(tx, projectId)
  const [sets, counts, runs, owners] = [await listSets(tx, projectId), await countCases(tx, projectId), await countRuns(tx, projectId), await deciders(tx, projectId, L.owners)]
  const ready = await readyCases(tx, sets.filter(({ tests }) => tests.kind === 'rule').map(({ id }) => id))
  const asked = []
  for (const { id, tests } of sets) {
    // a rule runs here with every case; of the others only what they expect is of interest
    const cases = tests.kind === 'rule' ? ready.filter(({ setId }) => setId === id) : (await differentAnswers(tx, id)).map(({ workflow, ...one }): ReadyCase & { locked: boolean } => ({ id: '0'.repeat(16), input: {}, start: null, day: null, ...one, ...(workflow !== null && { test: { workflow, input: {}, expect: {} } }) }))
    asked.push({ id, tests, open: cases.filter(({ locked }) => !locked), locked: cases.filter(({ locked }) => locked) })
  }
  const overview = await runTests({ task: 'overview', files: await textsOf(tx, project), sets: asked, withLocked })
  return {
    version: project.version,
    mayDecide: withLocked,
    package: overview?.package ?? { byHand: 0, made: 0, old: [], without: [], unreadable: 0 },
    sets: sets.map((set) => setJson(set, counts, runs, overview)),
    untouched: overview?.untouched ?? null,
    owners,
    tested: overview?.tested ?? [],
  }
}

/** The cases that are ready as tests of the newest version. The locked ones leave this only for somebody who may read them, or for a release. */
export async function testFiles(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, part: StudioTestFiles['part']): Promise<StudioTestFiles> {
  const project = await openProject(tx, projectId)
  const { locked: tests, noRoom } = part === 'release' ? await casesOfRelease(tx, project) : { locked: (await casesAsTests(tx, project))[part], noRoom: 0 }
  if (part !== 'open') await record(env, tx, actor, 'studio.tests.locked_read', projectId, { cases: tests.length })
  return { version: project.version, part, tests, ...(noRoom > 0 && { noRoom }) }
}

/** The sets with their cases that are ready, as the tasks of a release take them. */
async function setsWithCases(tx: OrgTx, projectId: string): Promise<Array<SetOfRelease & { cases: ReadyRow[] }>> {
  const sets = await listSets(tx, projectId)
  const ready = Map.groupBy(await readyCases(tx, sets.map(({ id }) => id)), ({ setId }) => setId)
  return sets.map(({ id, tests, allWithRelease }) => ({ id, tests, all: allWithRelease, cases: ready.get(id) ?? [] }))
}

export async function casesAsTests(tx: OrgTx, project: ProjectRow): Promise<{ open: Fields[]; locked: Fields[] }> {
  const [sets, files] = [await setsWithCases(tx, project.id), await textsOf(tx, project, withoutTests)]
  const testsOf = async (isLocked: boolean) => {
    const made = await runTests({ task: 'tests', files, sets: sets.map(({ id, tests, cases }) => ({ id, tests, cases: cases.filter(({ locked }) => locked === isLocked) })) })
    if (!made) throw tooLarge()
    return made.tests as unknown as Fields[]
  }
  return { open: await testsOf(false), locked: await testsOf(true) }
}

/**
 * What the tests of a release run beside the files of the package (STU-8, EVL-3): the locked cases, the real runs that somebody has taken into the
 * project as rows (EVA-6), and the open cases of the sets of which somebody said that all run (#2412). A report keeps only a number of each, because its
 * package does not have them. `noRoom`: open cases that should run and do not, because one run of the tests has no room for them.
 */
export async function casesOfRelease(tx: OrgTx, project: ProjectRow): Promise<{ locked: Fields[]; rows: RowOfRelease[]; noRoom: number }> {
  const made = await runTests({ task: 'release', files: await textsOf(tx, project, withoutTests), sets: await setsWithCases(tx, project.id) })
  if (!made) throw tooLarge()
  return {
    locked: made.tests as unknown as Fields[],
    rows: made.from.flatMap(({ setId, caseId, isOpen }, index) => (isOpen ? [{ test: made.tests[index]!.id, setId, caseId, title: made.tests[index]!.title }] : [])),
    noRoom: Object.values(made.noRoom).reduce((sum, count) => sum + count, 0),
  }
}

/** Open cases that should run with a release and have no room. Without a set of which all run, nothing is read for it. */
export async function noRoomIn(tx: OrgTx, project: ProjectRow): Promise<number> {
  return (await listSets(tx, project.id)).some(({ allWithRelease }) => allWithRelease) ? (await casesOfRelease(tx, project)).noRoom : 0
}

/** What of one set runs with a release now, and what would if all of it did: somebody sees it before they say so. */
export async function withRelease(tx: OrgTx, projectId: string, setId: string): Promise<StudioSetWithRelease> {
  const project = await openProject(tx, projectId)
  await knownSet(tx, projectId, setId)
  const [last, report, active] = [await lastTestsOf(tx, setId), await lastReport(tx, project), await lastPublished(tx, projectId)]
  const made = await runTests({
    task: 'with_release', files: await textsOf(tx, project, withoutTests), sets: await setsWithCases(tx, projectId), set: setId, report: report?.report.report ?? null, hasActive: Boolean(active),
  })
  if (!made) throw tooLarge()
  return { ...made, last }
}

/** Makes the tests of all approved rules and limits again, as a new version of the package. */
export async function makeAgain(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, base: number): Promise<StudioTestsMade> {
  await openProject(tx, projectId)
  await refuseChange(env, tx, actor, projectId, 'project')
  await knownVersion(tx, projectId, base)
  const files: Texts = (await readFiles(tx, projectId, base)).map(({ path, content }) => [path, content])
  const made = await runTests({ task: 'make', files })
  if (!made) throw tooLarge()
  if ('unreadable' in made) throw new ApiError('validation_failed', 'Some files of the package cannot be read. Repair them first.', { details: { reason: 'unreadable', files: made.unreadable.slice(0, 20) } })
  if (made.files.length === 0 && made.deleted.length === 0) return { version: base, saved: false, ...made.made }
  const { version, saved } = await saveVersion(env, tx, actor, projectId, { base, message: 'Tests made from the approved rules and limits', files: made.files.map(([path, content]) => ({ path, content })), deleted: made.deleted })
  return { version: version.version, saved, ...made.made }
}

// ── sets ─────────────────────────────────────────────────────────────────────

/** Whoever answers for a set has to be able to answer. */
export async function checkOwner(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  if (!(await isDecider(tx, projectId, userId))) throw refuse('ownerId', 'The owner of a set decides who was right, so it has to be somebody who may approve in this project: an Owner, an Admin, or a member whom one of them lets approve.')
}

export async function createSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, { title, tests, ownerId }: StudioTestSetCreate): Promise<StudioTestSet> {
  await checkTested(tx, await openProject(tx, projectId), tests)
  await holdProject(tx, projectId)
  if ((await countSets(tx, projectId)) >= L.sets) throw new ApiError('limit_reached', `A project can have at most ${L.sets} sets of cases.`, { details: { limit: 'studio_test_sets_per_project', max: L.sets } })
  if (ownerId === undefined && !(await isDecider(tx, projectId, actor.userId))) throw refuse('ownerId', 'Say who answers for this set: an Owner, an Admin or a Studio approver.')
  await checkOwner(tx, projectId, ownerId ?? actor.userId)
  const id = Bun.randomUUIDv7()
  await insertSet(tx, projectId, { id, title, tests, ownerId: ownerId ?? actor.userId, secret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'), userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.set_created', projectId, { setId: id, tests: `${tests.kind}/${tests.id}`, ownerId: ownerId ?? actor.userId })
  return oneSet(tx, projectId, id)
}

export async function checkTested(tx: OrgTx, project: ProjectRow, tests: StudioSetTests): Promise<void> {
  const answer = await runTests({ task: 'decision', files: await textsOf(tx, project, withoutTests), tests: tests as StudioTested, decision: {} })
  if (answer?.problem?.startsWith('The package has no')) throw refuse('tests', answer.problem)
}

export async function updateSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, to: StudioTestSetUpdate): Promise<StudioTestSet> {
  await holdProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  if (to.allWithRelease && set.tests.kind === 'runs') throw refuse('allWithRelease', 'A set of real runs runs with a release as a whole. There is nothing to turn on.')
  refuseOverwriting<{ title: string; ownerId: string | null }>({ title: set.title, ownerId: set.owner?.id ?? null }, to, to.was)
  const changed = {
    ...(to.allWithRelease !== undefined && to.allWithRelease !== set.allWithRelease && { allWithRelease: to.allWithRelease }), ...(to.title !== undefined && to.title !== set.title && { title: to.title }), ...(to.ownerId !== undefined && to.ownerId !== set.owner?.id && { ownerId: to.ownerId }),
  }
  if (Object.keys(changed).length > 0) {
    if (changed.ownerId) await checkOwner(tx, projectId, changed.ownerId)
    await changeSet(tx, setId, changed, new Date(env.now()))
    await record(env, tx, actor, 'studio.tests.set_changed', projectId, { setId, changed: Object.keys(changed) as Array<'title' | 'ownerId' | 'allWithRelease'>, ownerId: changed.ownerId ?? set.owner?.id ?? null, ...(changed.allWithRelease !== undefined && { allWithRelease: changed.allWithRelease }) })
  }
  return oneSet(tx, projectId, setId)
}

export async function removeSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string): Promise<void> {
  await holdProject(tx, projectId)
  await knownSet(tx, projectId, setId)
  const cases = (await countCases(tx, projectId)).filter((one) => one.setId === setId).reduce((sum, { count }) => sum + count, 0)
  await deleteSet(tx, projectId, setId)
  await record(env, tx, actor, 'studio.tests.set_deleted', projectId, { setId, cases })
}

// ── settled cases from a file ────────────────────────────────────────────────

async function readPast(tx: OrgTx, projectId: string, setId: string, { content, characters, separator, reading }: StudioPastLook, all: boolean): Promise<{ set: SetRow; past: Extract<Past, { ok: true }> }> {
  const project = await openProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const { kind, id } = set.tests
  if (kind === 'runs') throw new ApiError('validation_failed', 'This set has whole runs, and no table of settled cases has them. Take in a file that was saved from such a set.', { details: { reason: 'of_runs' } })
  const bytes = new Uint8Array(Buffer.from(content, 'base64'))
  if (bytes.length > L.fileBytes) throw new ApiError('payload_too_large', `A file can have at most ${L.fileBytes / 1024 / 1024} MB.`)
  const past = await runTests({
    task: 'past', files: await textsOf(tx, project, withoutTests), tests: { kind, id }, content: bytes, ...(characters && { characters }), ...(separator && { separator }), reading: reading ?? null, last: set.reading, secret: set.secret, all,
  })
  if (!past) throw tooLarge()
  if (!past.ok) throw new ApiError('validation_failed', past.message, { details: { field: 'content', problem: past.message } })
  return { set, past }
}

/** Reads a file and stores nothing of it. */
export async function lookPast(tx: OrgTx, projectId: string, setId: string, body: StudioPastLook): Promise<StudioPastLooked> {
  return (await readPast(tx, projectId, setId, body, false)).past.looked
}

export async function keepPast(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, { seen, leaveOut, reading, ...file }: StudioPastLook & { reading: Fields; seen: string; leaveOut: readonly number[] }): Promise<StudioPastKept> {
  const { past } = await readPast(tx, projectId, setId, { ...file, reading }, true)
  const { read, problems } = past.looked
  if (!read) throw refuse(`reading.${problems[0]?.field ?? ''}`, problems[0]?.message ?? 'Say which column holds what.')
  if (read.seen !== seen) throw new ApiError('conflict', 'The file gives other cases now, because the rules of the project have changed. Look at them again.', { details: { reason: 'other_cases' } })

  // from here on one after the other: two people with one file, or a set that is deleted meanwhile
  await holdProject(tx, projectId)
  await knownSet(tx, projectId, setId)
  const left = new Set(leaveOut)
  const cases = past.cases.filter(({ places }) => !places.some((place) => left.has(place)))
  const there = new Map((await holdCases(tx, setId, cases.map(({ id }) => id))).map((one) => [one.id, one]))
  const fresh = cases.filter(({ id }) => !there.has(id)).map(newCase)
  const total = (await countCases(tx, projectId)).reduce((sum, { count }) => sum + count, 0)
  if (total + fresh.length > L.cases) throw new ApiError('limit_reached', `A project can have at most ${L.cases} cases. It has ${total}, and this file has ${fresh.length} more.`, { details: { limit: 'studio_test_cases_per_project', max: L.cases } })
  const bytes = (await storedBytes(tx, projectId)) + fresh.reduce((sum, { input, start, said }) => sum + Buffer.byteLength(JSON.stringify([input, start, said])), 0)
  if (bytes > L.storedBytes) throw new ApiError('limit_reached', `The cases of a project can have at most ${L.storedBytes / 1024 / 1024} MB together.`, { details: { limit: 'studio_test_cases_bytes', max: L.storedBytes } })
  const again = cases.flatMap((one) => contradicted(there.get(one.id), one) ?? [])

  const at = new Date(env.now())
  await insertCases(tx, projectId, setId, fresh, { userId: actor.userId, at })
  await addSaid(tx, setId, again)
  // the names that a person typed are personal data, and nothing of them is kept
  const { names: _, ...kept } = reading
  await changeSet(tx, setId, { reading: kept }, at)
  const counts = { added: fresh.length, known: cases.length - fresh.length, open: [...fresh, ...again].filter(({ state }) => state === 'open').length, unusable: read.unusable, leftOut: past.cases.length - cases.length }
  await record(env, tx, actor, 'studio.tests.cases_kept', projectId, { setId, ...counts })
  return counts
}

const newCase = ({ id, input, start, day, said, because }: KeptCase): NewCase => ({ id, input, start, day, said, because, state: because ? 'open' : 'ready', right: because ? null : said[0]!.decision })

/** What a file changes in a case that is here already, or null. What a person has decided stays. */
function contradicted(there: CaseRow | undefined, { said }: KeptCase): Pick<CaseRow, 'id' | 'said' | 'state' | 'because' | 'right'> | null {
  const more = there ? said.filter(({ decision }) => !there.said.some((one) => Bun.deepEquals(one.decision, decision))) : []
  if (!there || more.length === 0) return null
  const { id, state, because, right, whoWasRight } = there
  const all = [...there.said, ...more]
  return state === 'left_out' || whoWasRight !== null ? { id, said: all, state, because, right } : { id, said: all, state: 'open', because: 'two_decisions', right: null }
}

// ── cases ────────────────────────────────────────────────────────────────────

/** What the rule says to these cases, or null for a set of an agent or a workflow. */
async function askRule(tx: OrgTx, project: ProjectRow, tests: StudioSetTests, cases: readonly CaseRow[]): Promise<Now[] | null> {
  if (tests.kind !== 'rule' || cases.length === 0) return null
  return runTests({ task: 'now', files: await textsOf(tx, project, withoutTests), tests: { kind: tests.kind, id: tests.id }, cases: cases.map(({ id, input, start, day, right }) => ({ id, input, start, day, right })) })
}

export async function casesOf(tx: OrgTx, projectId: string, setId: string, query: { state?: CaseRow['state']; locked?: 'true' | 'false'; after?: string; limit: number; search: string }, withLocked: boolean): Promise<StudioTestCases> {
  const project = await openProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const words = wordsOf(query.search)
  const rows = await listCases(tx, setId, { state: query.state ?? null, locked: query.locked === undefined ? null : query.locked === 'true', after: query.after ?? null, withLocked, words }, query.limit + 1)
  const page = rows.slice(0, query.limit)
  const now = await askRule(tx, project, set.tests, page)
  const runs = await askRuns(tx, project, set, page)
  return {
    cases: page.map((one, index) => ({ ...withProblem(one, runs), now: now?.[index] ?? null })), more: rows.length > query.limit, found: words.length === 0 ? null : await foundWith(tx, setId, withLocked, words),
    choices: runs?.choices ?? null,
  }
}

/** What the runs on this page can end with in the newest version, and which of them it cannot run. Null for every other set. */
async function askRuns(tx: OrgTx, project: ProjectRow, set: SetRow, cases: readonly CaseRow[]): Promise<TestsResult<Extract<TestsTask, { task: 'runs' }>> | null> {
  if (set.tests.kind !== 'runs') return null
  const all = await runsWithTests(tx, set.id, cases.map(({ id }) => id))
  const looked = await runTests({ task: 'runs', files: await textsOf(tx, project, withoutTests), cases: all.map(({ test: { input: _, ...test }, ...one }) => ({ ...one, test })) })
  if (!looked) throw tooLarge()
  return looked
}
const withProblem = (one: CaseRow, runs: Awaited<ReturnType<typeof askRuns>>): CaseRow => (one.run && runs ? { ...one, run: { ...one.run, problem: runs.problems[one.id] ?? null } } : one)

async function foundWith(tx: OrgTx, setId: string, withLocked: boolean, words: string[][]): Promise<StudioTestCases['found']> {
  const counts = await countWithWords(tx, setId, { withLocked, words })
  const sum = (is: (one: (typeof counts)[number]) => boolean) => counts.filter(is).reduce((all, { count }) => all + count, 0)
  return {
    ready: sum(({ state, locked }) => state === 'ready' && !locked), open: sum(({ state }) => state === 'open'), leftOut: sum(({ state }) => state === 'left_out'), locked: withLocked ? sum(({ locked }) => locked) : null,
  }
}

export async function decide(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, caseId: string, body: Required<Pick<StudioCaseDecide, 'who' | 'revision' | 'note'>> & Pick<StudioCaseDecide, 'said' | 'right'>): Promise<StudioTestCase> {
  const project = await openProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const [there] = await holdCases(tx, setId, [caseId])
  if (!there) throw new ApiError('not_found', 'This set has no such case.')
  if (there.revision !== body.revision) throw new ApiError('conflict', 'Somebody changed this case in the meantime. Look at it again.', { details: { reason: 'changed', revision: there.revision } })
  if (there.run?.path) throw new ApiError('conflict', `This case is a file of the package now, ${there.run.path}. Change the file.`, { details: { reason: 'is_a_file', path: there.run.path } })
  const { who, right } = await answerOf(tx, project, set, there, body)
  const isWrong = body.who === 'wrong'
  await decideCase(tx, setId, caseId, { state: isWrong ? 'open' : right ? 'ready' : 'left_out', because: isWrong ? 'was_wrong' : null, right, who, note: body.note, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.case_decided', projectId, { setId, caseId, who: body.who, because: there.because, locked: there.locked })
  const [after] = await holdCases(tx, setId, [caseId])
  const now = await askRule(tx, project, set.tests, [after!])
  return { ...withProblem(after!, await askRuns(tx, project, set, [after!])), now: now?.[0] ?? null }
}

interface Answer {
  who: CaseRow['whoWasRight']
  /** What the test expects from now on. Null: the case is left out, or somebody says it later. */
  right: Fields | null
}
async function answerOf(tx: OrgTx, project: ProjectRow, set: SetRow, there: CaseRow, body: Pick<StudioCaseDecide, 'who' | 'said' | 'right'>): Promise<Answer> {
  if (body.who === 'nobody') return { who: null, right: null }
  if (set.tests.kind === 'runs') return endOf(tx, project, set, there, body)
  if (body.who === 'wrong') throw refuse('who', 'Say what was right, or leave the case out.')
  return { who: body.who, right: await decisionOf(tx, project, set, there, { ...body, who: body.who }) }
}

/** What a real run should have ended with. */
async function endOf(tx: OrgTx, project: ProjectRow, set: SetRow, there: CaseRow, { who, right }: Pick<StudioCaseDecide, 'who' | 'right'>): Promise<Answer> {
  const came = there.said[0]!.decision
  if (who === 'person') return { who, right: came }
  if (who === 'wrong') return { who: null, right: null }
  if (who !== 'other') throw refuse('who', 'No rule decides a whole run. Say whether its end was right.')
  if (!right || Object.keys(right).length === 0) throw refuse('right', 'Say what would have been right.')
  const [run] = await runsWithTests(tx, set.id, [there.id])
  const answer = await runTests({ task: 'run_right', files: await textsOf(tx, project, withoutTests), test: run!.test, right })
  if (!answer) throw tooLarge()
  if (answer.problem) throw refuse('right', answer.problem)
  return isCorrected(came, right) ? { who, right } : { who: 'person', right: came }
}

async function decisionOf(tx: OrgTx, project: ProjectRow, set: SetRow, there: CaseRow, { who, said, right }: { who: 'person' | 'rule' | 'other'; said?: number; right?: Fields }): Promise<Fields> {
  if (who === 'person') {
    if (said === undefined && there.said.length > 1) throw refuse('said', 'The people of then decided in several ways. Say which one was right.')
    const one = there.said[said ?? 0]
    if (!one) throw refuse('said', 'There is no such decision.')
    return one.decision
  }
  if (who === 'rule') {
    const [now] = (await askRule(tx, project, set.tests, [there])) ?? []
    if (!now?.decision) throw refuse('who', now?.message ?? 'No rule decides this alone.')
    if (right && !Bun.deepEquals(right, now.decision)) throw new ApiError('conflict', 'The rule says something else now than what this person saw. Look at the case again.', { details: { reason: 'rule_changed' } })
    // of the rule's answer only what people decided too
    const decided = new Set(there.said.flatMap(({ decision }) => Object.keys(decision)))
    return Object.fromEntries(Object.entries(now.decision).filter(([name]) => decided.has(name)))
  }
  if (!right || Object.keys(right).length === 0) throw refuse('right', 'Say what was right.')
  const answer = await runTests({ task: 'decision', files: await textsOf(tx, project, withoutTests), tests: set.tests as StudioTested, decision: right })
  if (!answer) throw tooLarge()
  if (answer.problem) throw refuse('right', answer.problem)
  return right
}

export async function lock(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, body: StudioCasesLock): Promise<StudioCasesLocked> {
  await holdProject(tx, projectId)
  await knownSet(tx, projectId, setId)
  const changed = 'share' in body ? await lockShare(tx, setId, body.share) : await lockCases(tx, setId, body.cases, body.locked)
  const locked = (await countCases(tx, projectId)).filter((one) => one.setId === setId && one.locked).reduce((sum, { count }) => sum + count, 0)
  if (changed > 0) await record(env, tx, actor, 'studio.tests.locked', projectId, { setId, cases: changed, locked: 'share' in body || body.locked, all: locked })
  return { changed, locked }
}
