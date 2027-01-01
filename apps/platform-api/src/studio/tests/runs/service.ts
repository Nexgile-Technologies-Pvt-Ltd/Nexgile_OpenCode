/**
 * Test sets out of real runs (EVA-6, docs/agents/test-sets.md): how one comes from a Runtime, and how its decided cases come into the project.
 *
 * Somebody proposes them, and somebody else accepts: until then no test of the project knows of them. Who accepts sees which cases come and names
 * exactly these. When a case was changed in the meantime, they look again.
 *
 * Every step writes its audit row in its own transaction. No row and no log line holds a word of a case.
 */
import type { StudioLinkCaseProblem, StudioLinkCaseSet } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS, STUDIO_TEST_SETS_LIMITS as L, STUDIO_TESTS_LIMITS, type StudioSetChange, type StudioSetPart, type StudioTestSet } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { refuseChange } from '../../branches/check.ts'
import { projectOf } from '../../case-tests/store.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../../projects/service.ts'
import { type TellEnv, tellSetDecided, tellSetWaits } from '../../second-person.ts'
import { runTests } from '../run.ts'
import { knownSet, oneSet, record, setTitle, textsOf, tooLarge, withoutTests } from '../shared.ts'
import { countCases, countSets, deciders, insertCases, type NewCase, type SetRow, storedBytes, touchSet } from '../store.ts'
import { beginSent, type DecidedRun, dropUnfinished, findSent, finishSent, holdSet, runtimeName, setAnswered, setAsked, takeRuns, waitingRuns } from './store.ts'
import { type CameRun, isCorrected } from './tasks.ts'

type Person = StudioActor & { userId: string }

const FROM_RUNTIME: StudioActor = { userId: null, audit: { type: 'system', id: 'studio-link' }, meta: { requestId: null, ip: null, userAgent: null } }

// ── from a Runtime ───────────────────────────────────────────────────────────

/** The tests of a part, or null when this Studio cannot read one of them: a later version made it. Asked before a transaction is open. */
export const readPart = ({ rows }: Pick<StudioLinkCaseSet, 'rows'>): Promise<CameRun[] | null> => runTests({ task: 'came', tests: rows.map(({ test }) => test) })

const DAY_MS = 86_400_000
/** So long the parts of a set may stay away. A Runtime that is there asks again every hour, also when there is no room. */
const UNFINISHED_DAYS = 90

/** Keeps a part of a set. The same part again changes nothing, also when people have worked on the set since. */
export async function keepPart(env: Pick<StudioEnv, 'audit' | 'now'>, tx: OrgTx, runtimeId: string, sent: StudioLinkCaseSet, read: CameRun[] | null): Promise<StudioLinkCaseProblem | null> {
  if (read === null) return 'not_usable'
  const known = await findSent(tx, sent.id)
  // the number of a set is made by the Runtime that sends it
  if (known && known.runtimeId !== runtimeId) return 'not_usable'
  if (known?.isWhole) return null
  // the rest of a set that somebody has deleted here
  if (!known && sent.rows.length === 0) return null
  const projectId = known?.projectId ?? (await projectOf(tx, runtimeId, { package: sent.package, digest: sent.rows[0]!.digest }))
  if (projectId === null || !(await holds(tx, projectId))) return 'package_unknown'

  const at = new Date(env.now())
  await dropUnfinished(tx, projectId, new Date(at.getTime() - UNFINISHED_DAYS * DAY_MS))
  // asked again, now that the project is held: the same part can have come twice at the same moment
  const begun = await findSent(tx, sent.id)
  if (begun?.isWhole) return null
  let setId = begun?.id
  const cases = sent.rows.map((row, index) => newCase(row, read[index]!))
  const all = (await countCases(tx, projectId)).reduce((sum, { count }) => sum + count, 0)
  const bytes = (await storedBytes(tx, projectId)) + cases.reduce((sum, { input, said, run }) => sum + Buffer.byteLength(JSON.stringify([input, said, run])), 0)
  const isFull = bytes > STUDIO_TESTS_LIMITS.storedBytes || all + (setId ? cases.length : sent.tests) > STUDIO_TESTS_LIMITS.cases || (!setId && (await countSets(tx, projectId)) >= STUDIO_TESTS_LIMITS.sets)
  if (isFull) {
    if (setId) await touchSet(tx, setId, at)
    return 'full'
  }
  if (!setId) {
    setId = Bun.randomUUIDv7()
    await beginSent(tx, projectId, {
      id: setId, sentId: sent.id, title: setTitle(sent.name) || sent.package, package: sent.package, secret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'), at,
      sent: {
        runtimeId, runtime: (await runtimeName(tx, runtimeId)) ?? '', moved: sent.moved, tests: sent.tests,
        replaced: sent.replaced.map(({ kind, values, places, made }) => ({ kind: kind.slice(0, 100), values, places, made: made.map((one) => one.toWellFormed()) })),
      },
    })
  }
  await insertCases(tx, projectId, setId, cases, { userId: null, at })
  if (!sent.isLast) {
    await touchSet(tx, setId, at)
    return null
  }
  await finishSent(tx, setId, at)
  const own = (await countCases(tx, projectId)).filter((one) => one.setId === setId)
  const count = (state?: string) => own.filter((one) => state === undefined || one.state === state).reduce((sum, one) => sum + one.count, 0)
  await record(env, tx, FROM_RUNTIME, 'studio.tests.set_came', projectId, { setId, runtimeId, cases: count(), toLookAt: count('open') })
  return null
}

/** False: somebody has deleted the project. */
async function holds(tx: OrgTx, projectId: string): Promise<boolean> {
  try {
    await holdProject(tx, projectId)
    return true
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return false
    throw err
  }
}

/** What people of the Runtime confirmed is right as it came out. About every other end somebody has to say something. */
function newCase({ id, version, digest, says, note, made }: StudioLinkCaseSet['rows'][number], { test, input, end, day }: CameRun): NewCase {
  const because = says === 'confirmed' || says === 'corrected' ? null : says === 'wrong' || says === 'taken_back' ? ('was_wrong' as const) : ('to_look_at' as const)
  return {
    id, input, start: null, day, said: [{ decision: end, day, times: 1 }], state: because ? 'open' : 'ready', because, right: because ? null : end,
    run: { test, says: says.slice(0, 100), version, digest, note, made },
  }
}

// ── into the project ─────────────────────────────────────────────────────────

const conflict = (reason: string, message: string): ApiError => new ApiError('conflict', message, { details: { reason } })

async function setOfRuns(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  const set = await knownSet(tx, projectId, setId)
  if (set.tests.kind !== 'runs') throw new ApiError('validation_failed', 'The cases of this set are tests of the project already.', { details: { reason: 'not_of_runs' } })
  return set
}

/** Somebody else accepts what a person proposes, as long as there is somebody else who may. */
async function isOwnToAccept(tx: OrgTx, projectId: string, set: SetRow, userId: string): Promise<boolean> {
  return set.asked?.by?.id !== userId || (await deciders(tx, projectId, 2)).every(({ id }) => id === userId)
}

const seenOf = async (set: SetRow, cases: readonly DecidedRun[]): Promise<string> =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([`${set.asked!.for} ${set.asked!.at}`, ...cases.map(({ id, revision, locked }) => `${id} ${revision} ${locked}`)].join('\n')))).toString('base64url')

/** What would come into the project now. */
export async function changeOf(tx: OrgTx, projectId: string, setId: string, { userId, mayDecide }: { userId: string; mayDecide: boolean }): Promise<StudioSetChange> {
  const project = await openProject(tx, projectId)
  const set = await setOfRuns(tx, projectId, setId)
  if (!set.asked) throw new ApiError('not_found', 'Nobody proposes to take cases of this set into the project now.')
  const cases = await waitingRuns(tx, setId)
  const looked = await runTests({ task: 'runs', files: await textsOf(tx, project, withoutTests), cases: cases.map(({ id, test: { input: _, ...test }, right }) => ({ id, test, right })) })
  if (!looked) throw tooLarge()
  // of a locked case nobody hears more than its number, and whoever accepts reads it in the set
  const problems = cases.flatMap(({ id, test, locked }) => (Object.hasOwn(looked.problems, id) && (mayDecide || !locked) ? [{ caseId: id, title: String(test.title), message: looked.problems[id]! }] : []))
  const counts = (await oneSet(tx, projectId, setId)).runs!.counts
  const whyNot = !mayDecide ? 'role' : (await isOwnToAccept(tx, projectId, set, userId)) ? null : 'own_change'
  return {
    seen: await seenOf(set, cases), asked: set.asked, cases: cases.length, corrected: cases.filter(({ said, right }) => isCorrected(said, right!)).length, stay: counts.toLookAt, locked: cases.filter(({ locked }) => locked).length,
    problems: problems.slice(0, L.problems), allProblems: problems.length, mayAnswer: whyNot === null, whyNot,
  }
}

export async function askForSet(env: StudioEnv & TellEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, as: StudioSetPart): Promise<StudioTestSet> {
  const project = await holdProject(tx, projectId)
  const set = await setOfRuns(tx, projectId, setId)
  // a request that was sent a second time
  if (set.asked?.by?.id === actor.userId && set.asked.for === as) return oneSet(tx, projectId, setId)
  if (set.asked) throw conflict('asked', 'Somebody has proposed this already. It waits for a person who accepts it.')
  const { decided } = (await oneSet(tx, projectId, setId)).runs!.counts
  if (decided === 0) throw conflict('nothing_decided', 'No case of this set is ready for the project. Say of some of them whether their end was right.')
  await setAsked(tx, setId, { for: as, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.tests.set_asked', projectId, { setId, as, cases: decided })
  await tellSetWaits(env, tx, actor.userId, { projectId, name: project.title }, { id: setId, title: set.title, last: set.answered?.at ?? null })
  return oneSet(tx, projectId, setId)
}

/** Whoever proposed it takes it back, and so does everybody who may decide. */
export async function takeBackAsk(env: StudioEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, mayDecide: boolean): Promise<StudioTestSet> {
  await holdProject(tx, projectId)
  const set = await setOfRuns(tx, projectId, setId)
  if (!set.asked) return oneSet(tx, projectId, setId)
  if (set.asked.by?.id !== actor.userId && !mayDecide) throw new ApiError('forbidden', 'Somebody else has proposed this. They can take it back, and whoever may decide in this project can decline it.')
  await setAsked(tx, setId, null)
  await record(env, tx, actor, 'studio.tests.set_ask_taken_back', projectId, { setId })
  return oneSet(tx, projectId, setId)
}

async function askedNow(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  await holdSet(tx, projectId, setId)
  const set = await setOfRuns(tx, projectId, setId)
  if (!set.asked) throw conflict('not_asked', 'This does not wait any more: somebody has accepted it, declined it or taken it back.')
  return set
}

export async function acceptSet(env: StudioEnv & TellEnv, tx: OrgTx, actor: Person, projectId: string, setId: string, seen: string): Promise<StudioTestSet> {
  const project = await holdProject(tx, projectId)
  const set = await askedNow(tx, projectId, setId)
  if (!(await isOwnToAccept(tx, projectId, set, actor.userId))) throw new ApiError('forbidden', 'You have proposed this yourself. Somebody else who may decide in this project has to accept it.', { details: { reason: 'own_change' } })
  await refuseChange(env, tx, actor, projectId, 'project')
  const cases = await waitingRuns(tx, setId)
  if (cases.length === 0 || (await seenOf(set, cases)) !== seen) throw conflict('other_cases', 'Other cases would come now than those that you saw. Look at them again.')
  const asked = set.asked!
  let [taken, version]: [Array<{ id: string; path: string | null }>, number | null] = [cases.map(({ id }) => ({ id, path: null })), null]
  if (asked.for === 'files') {
    // a file of the package is there for everybody who improves the agent to read, so a locked case is none
    const made = await runTests({ task: 'run_files', files: await textsOf(tx, project), cases: cases.filter(({ locked }) => !locked).map(({ id, test, right }) => ({ id, test, right })) })
    if (!made) throw tooLarge()
    if (made.files.length > 0) {
      const saved = await saveVersion(
        env, tx, actor, projectId,
        { base: project.version, message: `${made.files.length === 1 ? '1 test' : `${made.files.length} tests`} from real runs: ${set.title}`.slice(0, STUDIO_PROJECT_LIMITS.message).toWellFormed(), files: made.files.map(({ path, content }) => ({ path, content })), deleted: [] },
        'person', asked.by ? [asked.by.id] : [],
      )
      version = saved.version.version
    }
    taken = [...made.files.map(({ caseId, path }) => ({ id: caseId, path })), ...cases.filter(({ locked }) => locked).map(({ id }) => ({ id, path: null }))]
  }
  await takeRuns(tx, setId, taken)
  await setAnswered(tx, setId, { how: 'accepted', userId: actor.userId, at: new Date(env.now()), cases: taken.length, version })
  await record(env, tx, actor, 'studio.tests.set_accepted', projectId, { setId, as: asked.for, cases: taken.length, version, askedBy: asked.by?.id ?? null })
  await tellSetDecided(env, tx, actor.userId, { projectId, name: project.title }, { id: setId, title: set.title, by: asked.by?.id ?? null, at: asked.at }, 'approved')
  return oneSet(tx, projectId, setId)
}

export async function declineSet(env: StudioEnv & TellEnv, tx: OrgTx, actor: Person, projectId: string, setId: string): Promise<StudioTestSet> {
  const project = await holdProject(tx, projectId)
  const { asked, answered } = await setOfRuns(tx, projectId, setId)
  // the same: nothing waits any more, because this person has declined it
  if (!asked && answered?.how === 'declined' && answered.by?.id === actor.userId) return oneSet(tx, projectId, setId)
  const set = await askedNow(tx, projectId, setId)
  await setAnswered(tx, setId, { how: 'declined', userId: actor.userId, at: new Date(env.now()), cases: 0, version: null })
  await record(env, tx, actor, 'studio.tests.set_declined', projectId, { setId, askedBy: set.asked!.by?.id ?? null })
  await tellSetDecided(env, tx, actor.userId, { projectId, name: project.title }, { id: setId, title: set.title, by: set.asked!.by?.id ?? null, at: set.asked!.at }, 'refused')
  return oneSet(tx, projectId, setId)
}
