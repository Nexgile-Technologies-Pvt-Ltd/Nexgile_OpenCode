/**
 * A test set as a file (EVA-6, docs/agents/test-sets.md): saved for people and their spreadsheets, or for programs, and taken in again.
 *
 * What a file says is right counts as decided by whoever takes it in, when they may decide. From everybody else such cases come in as open ones. A
 * locked case leaves and enters only with somebody who may read it. No audit row and no log line holds a word of a case.
 */
import type { SavedCase } from '@nexgile/agent-spec/make-tests'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_TEST_SETS_LIMITS as L, STUDIO_TESTS_LIMITS, type StudioSavedKept, type StudioSavedLooked, type StudioTestSet } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../../projects/service.ts'
import type { ProjectRow } from '../../projects/store.ts'
import { runTests } from '../run.ts'
import { knownSet, oneSet, record, refuse, setTitle, textsOf, tooLarge, withoutTests } from '../shared.ts'
import { checkOwner, checkTested } from '../service.ts'
import { countCases, countSets, insertCases, insertSet, isDecider, type NewCase, type SetRow, storedBytes, touchSet } from '../store.ts'
import type { ReadSet } from './tasks.ts'
import { type RunForStore, storedRun } from './stored.ts'
import { changeCases, savedCases } from './store.ts'

type Person = StudioActor & { userId: string }
type Fields = Record<string, unknown>

export async function saveSet(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, { as, separator }: { as: 'csv' | 'lines'; separator: ',' | ';' }, withLocked: boolean): Promise<{ title: string; bytes: Uint8Array }> {
  const project = await openProject(tx, projectId)
  const set = await knownSet(tx, projectId, setId)
  const cases = (await savedCases(tx, set, withLocked)).map(({ one }) => one)
  const made = await runTests({ task: 'save_set', files: await textsOf(tx, project, withoutTests), tests: set.tests, cases, as, separator })
  if (!made) throw tooLarge()
  if (!made.ok) throw new ApiError('validation_failed', `${made.tooLarge === 1 ? 'One case is' : `${made.tooLarge} cases are`} too large for a table. Save the set as JSON lines.`, { details: { reason: 'too_large_for_a_table', cases: made.tooLarge } })
  await record(env, tx, actor, 'studio.tests.set_saved', projectId, { setId, as, cases: cases.length, locked: cases.filter(({ locked }) => locked).length })
  return { title: set.title, bytes: made.bytes }
}

type Read = Extract<ReadSet, { ok: true }> & { seen: string | null; set: SetRow | null }

async function read(tx: OrgTx, project: ProjectRow, { content, setId }: { content: string; setId?: string }, mayDecide: boolean): Promise<Read> {
  const set = setId === undefined ? null : await knownSet(tx, project.id, setId)
  const bytes = new Uint8Array(Buffer.from(content, 'base64'))
  if (bytes.length > L.packedBytes) throw new ApiError('payload_too_large', `A packed file can have at most ${L.packedBytes / 1024 / 1024} MB.`)
  // the locked ones go along: whoever may not read them hears of one in the file only that it is locked
  const here = set ? await savedCases(tx, set, true) : []
  const found = await runTests({ task: 'read_set', files: await textsOf(tx, project, withoutTests), content: bytes, tests: set?.tests ?? null, here, mayDecide })
  if (!found) throw tooLarge()
  if (!found.ok) throw new ApiError('validation_failed', found.message, { details: { field: 'content', problem: found.message } })
  const all = [...found.added.map(({ one, isMark }) => [one, isMark, null]), ...found.changed.map(({ one, isMark, revision }) => [one, isMark, revision])]
  const digest = all.length === 0 ? null : Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([mayDecide, all])))).toString('base64url')
  return { ...found, set, seen: digest }
}

/** Reads a file and stores nothing of it. */
export async function lookSaved(tx: OrgTx, projectId: string, body: { content: string; setId?: string }, mayDecide: boolean): Promise<StudioSavedLooked> {
  const { looked, seen, set } = await read(tx, await openProject(tx, projectId), body, mayDecide)
  // how many cases of a set are locked is no secret, but which of them a file has not
  return { ...looked, ...(set && !mayDecide && { missing: Math.max(0, looked.missing - (await oneSet(tx, projectId, set.id)).locked) }), takesMarks: mayDecide, seen }
}

export async function keepSaved(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, body: { content: string; setId?: string; seen: string; title?: string; ownerId?: string }, mayDecide: boolean): Promise<StudioSavedKept> {
  // one after the other: two people with one file, or a set that is deleted meanwhile
  const project = await holdProject(tx, projectId)
  const { looked, added, changed, seen, set } = await read(tx, project, body, mayDecide)
  // a file that changes nothing here has no `seen`: whoever sends one has seen something else
  if (seen !== body.seen) throw new ApiError('conflict', 'The file changes other cases now than those that you saw, because the set or the project was changed. Look at it again.', { details: { reason: 'other_cases' } })

  const at = new Date(env.now())
  const by = { userId: actor.userId, at }
  const counts = await countCases(tx, projectId)
  const total = counts.reduce((sum, { count }) => sum + count, 0)
  if (total + added.length > STUDIO_TESTS_LIMITS.cases) {
    throw new ApiError('limit_reached', `A project can have at most ${STUDIO_TESTS_LIMITS.cases} cases. It has ${total}, and this file has ${added.length} more.`, { details: { limit: 'studio_test_cases_per_project', max: STUDIO_TESTS_LIMITS.cases } })
  }
  const fresh = added.map(({ one, isMark }) => newCase(one, isMark))
  const others = changed.map((one) => ({ ...one, shown: storedRun(one.one) }))
  const size = [...fresh, ...others.map(({ one, shown }) => ({ ...one, ...shown }))].reduce((sum, { input, start, said, right, run }) => sum + Buffer.byteLength(JSON.stringify([input, start, said, right, run ?? null])), 0)
  if ((await storedBytes(tx, projectId)) + size > STUDIO_TESTS_LIMITS.storedBytes) {
    throw new ApiError('limit_reached', `The cases of a project can have at most ${STUDIO_TESTS_LIMITS.storedBytes / 1024 / 1024} MB together.`, { details: { limit: 'studio_test_cases_bytes', max: STUDIO_TESTS_LIMITS.storedBytes } })
  }
  const target = set ?? (await newSet(env, tx, actor, project, looked, body))
  await insertCases(tx, projectId, target.id, fresh, by)
  // they were read in this transaction, which holds the project
  if ((await changeCases(tx, target.id, others, by)) !== others.length) throw new ApiError('conflict', 'Somebody changed a case in the meantime. Look at the file again.', { details: { reason: 'other_cases' } })
  await touchSet(tx, target.id, at)
  await record(env, tx, actor, 'studio.tests.set_taken_in', projectId, { setId: target.id, added: fresh.length, changed: others.length, marks: [...added, ...changed].filter(({ isMark }) => isMark).length, notUsed: looked.allProblems })
  return { setId: target.id, added: fresh.length, changed: others.length }
}

async function newSet(env: StudioEnv, tx: OrgTx, actor: Person, project: ProjectRow, { tests }: Pick<StudioSavedLooked, 'tests'>, { title, ownerId }: { title?: string; ownerId?: string }): Promise<Pick<StudioTestSet, 'id'>> {
  if (title === undefined) throw refuse('title', 'Give the set a name.')
  if (tests!.kind !== 'runs') await checkTested(tx, project, { kind: tests!.kind, id: tests!.id })
  if ((await countSets(tx, project.id)) >= STUDIO_TESTS_LIMITS.sets) throw new ApiError('limit_reached', `A project can have at most ${STUDIO_TESTS_LIMITS.sets} sets of cases.`, { details: { limit: 'studio_test_sets_per_project', max: STUDIO_TESTS_LIMITS.sets } })
  const owner = ownerId ?? ((await isDecider(tx, project.id, actor.userId)) ? actor.userId : null)
  if (owner === null) throw refuse('ownerId', 'Say who answers for this set: an Owner, an Admin or a Studio approver.')
  await checkOwner(tx, project.id, owner)
  const id = Bun.randomUUIDv7()
  await insertSet(tx, project.id, { id, title: setTitle(title), tests: tests!, ownerId: owner, secret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'), userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.set_created', project.id, { setId: id, tests: `${tests!.kind}/${tests!.id}`, ownerId: owner })
  return { id }
}

function newCase(one: SavedCase, isMark: boolean): NewCase {
  const { input, run }: { input: Fields; run: RunForStore | null } = storedRun(one)
  return { id: one.id, state: one.state, because: one.because, input, start: one.start, day: one.day, said: one.said as NewCase['said'], right: one.right, run, locked: one.locked, note: one.note, who: one.who, isDecided: isMark }
}
