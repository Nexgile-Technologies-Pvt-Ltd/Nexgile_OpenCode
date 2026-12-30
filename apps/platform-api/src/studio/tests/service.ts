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
  type StudioTestSet, type StudioTestSetCreate, type StudioTestSetUpdate, type StudioTestsMade,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { wordsOf } from './search.ts'
import { addSaid, changeSet, countCases, countWithWords, decideCase, deciders, deleteSet, differentAnswers, findSet, holdCases, insertCases, insertSet, isDecider, listCases, listSets, lockCases, lockShare, readyCases, storedBytes, type CaseCount, type CaseRow, type NewCase, type SetRow } from './store.ts'
import type { KeptCase, Now, Overview, Past, ReadyCase, Texts } from './tasks.ts'
import { runTests } from './run.ts'

type Person = StudioActor & { userId: string }
type Fields = Record<string, unknown>

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)
}

const refuse = (field: string, message: string): ApiError => new ApiError('validation_failed', message, { details: { field } })
const tooLarge = (): ApiError => new ApiError('validation_failed', 'Reading this takes too long. Take a smaller file, or a part of the cases.', { details: { reason: 'too_long' } })

async function textsOf(tx: OrgTx, project: ProjectRow, wanted: (path: string) => boolean = () => true): Promise<Texts> {
  return (await readFiles(tx, project.id, project.version)).filter(({ path }) => wanted(path)).map(({ path, content }) => [path, content])
}
/** What a case needs of the package: the tests of a large one are most of its files. */
const withoutTests = (path: string): boolean => !path.startsWith('tests/')

async function knownSet(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  const set = await findSet(tx, projectId, setId)
  if (!set) throw new ApiError('not_found', 'This project has no such set of cases.')
  return set
}

// ── the page ─────────────────────────────────────────────────────────────────

export async function testsOf(tx: OrgTx, projectId: string, withLocked: boolean): Promise<StudioTests> {
  const project = await openProject(tx, projectId)
  const [sets, counts, owners] = [await listSets(tx, projectId), await countCases(tx, projectId), await deciders(tx, projectId, L.owners)]
  const ready = await readyCases(tx, sets.filter(({ tests }) => tests.kind === 'rule').map(({ id }) => id))
  const asked = []
  for (const { id, tests } of sets) {
    // a rule runs here with every case; of the others only what they expect is of interest
    const cases = tests.kind === 'rule' ? ready.filter(({ setId }) => setId === id) : (await differentAnswers(tx, id)).map((one): ReadyCase & { locked: boolean } => ({ id: '0'.repeat(16), input: {}, start: null, day: null, ...one }))
    asked.push({ id, tests, open: cases.filter(({ locked }) => !locked), locked: cases.filter(({ locked }) => locked) })
  }
  const overview = await runTests({ task: 'overview', files: await textsOf(tx, project), sets: asked, withLocked })
  return {
    version: project.version,
    mayDecide: withLocked,
    package: overview?.package ?? { byHand: 0, made: 0, old: [], without: [], unreadable: 0 },
    sets: sets.map((set) => setJson(set, counts, overview)),
    untouched: overview?.untouched ?? null,
    owners,
    tested: overview?.tested ?? [],
  }
}

function setJson({ secret: _, createdAt, updatedAt, ...set }: SetRow, counts: readonly CaseCount[], overview: Overview | null): StudioTestSet {
  const own = counts.filter(({ setId }) => setId === set.id)
  const count = (state: CaseCount['state']) => own.find((one) => one.state === state && !one.locked)?.count ?? 0
  return {
    ...set,
    isThere: overview?.tested.some(({ kind, id }) => kind === set.tests.kind && id === set.tests.id) ?? true,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    cases: { ready: count('ready'), open: count('open'), leftOut: count('left_out') },
    locked: own.filter(({ locked }) => locked).reduce((sum, one) => sum + one.count, 0),
    results: overview?.results[set.id] ?? null,
  }
}

async function oneSet(tx: OrgTx, projectId: string, setId: string): Promise<StudioTestSet> {
  return setJson(await knownSet(tx, projectId, setId), await countCases(tx, projectId), null)
}

/** The cases that are ready as tests of the newest version. The locked ones leave this only for somebody who may read them, or for a release. */
export async function testFiles(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, part: 'open' | 'locked'): Promise<StudioTestFiles> {
  const project = await openProject(tx, projectId)
  const { open, locked } = await casesAsTests(tx, project)
  const tests = part === 'open' ? open : locked
  if (part === 'locked') await record(env, tx, actor, 'studio.tests.locked_read', projectId, { cases: tests.length })
  return { version: project.version, part, tests }
}

/** For the test report of a release (STU-8, EVL-3): `locked` goes into `testRelease` and `makeReport`, which keep only a number of each. */
export async function casesAsTests(tx: OrgTx, project: ProjectRow): Promise<{ open: Fields[]; locked: Fields[] }> {
  const sets = await listSets(tx, project.id)
  const ready = await readyCases(tx, sets.map(({ id }) => id))
  const files = await textsOf(tx, project, withoutTests)
  const of = async (locked: boolean): Promise<Fields[]> => {
    const made = await runTests({ task: 'tests', files, sets: sets.map(({ id, tests }) => ({ tests, cases: ready.filter((one) => one.setId === id && one.locked === locked) })) })
    if (!made) throw tooLarge()
    return made.tests as unknown as Fields[]
  }
  return { open: await of(false), locked: await of(true) }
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
async function checkOwner(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  if (!(await isDecider(tx, projectId, userId))) throw refuse('ownerId', 'The owner of a set decides who was right, so it has to be somebody who may approve in this project: an Owner, an Admin, or a member whom one of them lets approve.')
}

export async function createSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, { title, tests, ownerId }: StudioTestSetCreate): Promise<StudioTestSet> {
  await checkTested(tx, await openProject(tx, projectId), tests)
  await holdProject(tx, projectId)
  if ((await listSets(tx, projectId)).length >= L.sets) throw new ApiError('limit_reached', `A project can have at most ${L.sets} sets of cases.`, { details: { limit: 'studio_test_sets_per_project', max: L.sets } })
  if (ownerId === undefined && !(await isDecider(tx, projectId, actor.userId))) throw refuse('ownerId', 'Say who answers for this set: an Owner, an Admin or a Studio approver.')
  await checkOwner(tx, projectId, ownerId ?? actor.userId)
  const id = Bun.randomUUIDv7()
  await insertSet(tx, projectId, { id, title, tests, ownerId: ownerId ?? actor.userId, secret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'), userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.set_created', projectId, { setId: id, tests: `${tests.kind}/${tests.id}`, ownerId: ownerId ?? actor.userId })
  return oneSet(tx, projectId, id)
}

async function checkTested(tx: OrgTx, project: ProjectRow, tests: StudioTested): Promise<void> {
  const answer = await runTests({ task: 'decision', files: await textsOf(tx, project, withoutTests), tests, decision: {} })
  if (answer?.problem?.startsWith('The package has no')) throw refuse('tests', answer.problem)
}

export async function updateSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, to: StudioTestSetUpdate): Promise<StudioTestSet> {
  await holdProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const changed = { ...(to.title !== undefined && to.title !== set.title && { title: to.title }), ...(to.ownerId !== undefined && to.ownerId !== set.owner?.id && { ownerId: to.ownerId }) }
  if (Object.keys(changed).length > 0) {
    if (changed.ownerId) await checkOwner(tx, projectId, changed.ownerId)
    await changeSet(tx, setId, changed, new Date(env.now()))
    await record(env, tx, actor, 'studio.tests.set_changed', projectId, { setId, changed: Object.keys(changed) as Array<'title' | 'ownerId'>, ownerId: changed.ownerId ?? set.owner?.id ?? null })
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
  const bytes = new Uint8Array(Buffer.from(content, 'base64'))
  if (bytes.length > L.fileBytes) throw new ApiError('payload_too_large', `A file can have at most ${L.fileBytes / 1024 / 1024} MB.`)
  const past = await runTests({
    task: 'past', files: await textsOf(tx, project, withoutTests), tests: set.tests, content: bytes, ...(characters && { characters }), ...(separator && { separator }), reading: reading ?? null, last: set.reading, secret: set.secret, all,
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
async function askRule(tx: OrgTx, project: ProjectRow, tests: StudioTested, cases: readonly CaseRow[]): Promise<Now[] | null> {
  if (tests.kind !== 'rule' || cases.length === 0) return null
  return runTests({ task: 'now', files: await textsOf(tx, project, withoutTests), tests, cases: cases.map(({ id, input, start, day, right }) => ({ id, input, start, day, right })) })
}

export async function casesOf(tx: OrgTx, projectId: string, setId: string, query: { state?: CaseRow['state']; locked?: 'true' | 'false'; after?: string; limit: number; search: string }, withLocked: boolean): Promise<StudioTestCases> {
  const project = await openProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const words = wordsOf(query.search)
  const rows = await listCases(tx, setId, { state: query.state ?? null, locked: query.locked === undefined ? null : query.locked === 'true', after: query.after ?? null, withLocked, words }, query.limit + 1)
  const page = rows.slice(0, query.limit)
  const now = await askRule(tx, project, set.tests, page)
  return { cases: page.map((one, index) => ({ ...one, now: now?.[index] ?? null })), more: rows.length > query.limit, found: words.length === 0 ? null : await foundWith(tx, setId, withLocked, words) }
}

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
  const right = await answerOf(tx, project, set, there, body)
  await decideCase(tx, setId, caseId, { state: right ? 'ready' : 'left_out', right, who: body.who === 'nobody' ? null : body.who, note: body.note, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.case_decided', projectId, { setId, caseId, who: body.who, because: there.because, locked: there.locked })
  const [after] = await holdCases(tx, setId, [caseId])
  const now = await askRule(tx, project, set.tests, [after!])
  return { ...after!, now: now?.[0] ?? null }
}

/** What the test expects from now on, or null when the case is left out. */
async function answerOf(tx: OrgTx, project: ProjectRow, set: SetRow, there: CaseRow, { who, said, right }: Pick<StudioCaseDecide, 'who' | 'said' | 'right'>): Promise<Fields | null> {
  if (who === 'nobody') return null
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
  const answer = await runTests({ task: 'decision', files: await textsOf(tx, project, withoutTests), tests: set.tests, decision: right })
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
