/**
 * The tests of a draft in a connected Runtime (STU-8, #1470, docs/agents/studio-releases.md). Studio orders them for one version of a
 * project, and keeps the report that comes back as if somebody had added it: nothing in it is believed because a Runtime sent it.
 *
 * Somebody at a Runtime can want them too, when the models of an area there are other ones now (CNX-2, `runTestsFor`).
 *
 * One run at a time for a project. The report belongs to the version that ran, also when the project was changed meanwhile.
 */
import type { OrgTx } from '@nexgile/db'
import { StudioLinkTested, type StudioLinkAnswer, type StudioLinkTestsProblem, type StudioLinkTestsTaken, type StudioLinkTestsWanted } from '@nexgile/agent-spec/studio-link'
import { START_RULES } from '@nexgile/agent-spec/test-report'
import type { StudioTestRun } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { projectOf } from '../case-tests/store.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { keepJudgedRuns } from '../judges/tries.ts'
import { makeOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { casesOfRelease } from '../tests/service.ts'
import { refuseStep, type ReleaseEnv } from './env.ts'
import { keepReport } from './service.ts'
import { findRelease, lastPublished } from './store.ts'
import { lastRun, runOf } from './test-runs-view.ts'

/** The person is one of the Runtime, and Studio does not know them. The Runtime has their name in its record. */
const FROM_RUNTIME: StudioActor = { userId: null, audit: { type: 'system', id: 'studio-link' }, meta: { requestId: null, ip: null, userAgent: null } }

const isOpen = ({ state }: StudioTestRun): boolean => state === 'waiting' || state === 'running'

type TestRunEnv = Pick<ReleaseEnv, 'audit' | 'now' | 'encryptForOrg' | 'decryptForOrg' | 'triesPrograms'>

export async function runTests(env: TestRunEnv, tx: OrgTx, actor: StudioActor, projectId: string, { version, runtimeId, area }: { version: number; runtimeId: string; area: string }, orderId?: string): Promise<StudioTestRun> {
  const project = await holdProject(tx, projectId)
  if (version !== project.version) throw refuseStep('newer_version', 'Somebody changed the project meanwhile. Look at what is new, then start the tests again.', { version: project.version })
  const last = await lastRun(env, tx, projectId)
  if (last && isOpen(last)) throw refuseStep('tests_running', `The tests of version ${last.version} run already. Wait for them, or stop them.`, { testRun: last })
  const { locked } = await casesOfRelease(tx, project)
  const published = await lastPublished(tx, projectId)
  const before = published && (await findRelease(tx, published.projectId, published.id))
  const made = await makeOrder(env, tx, actor, {
    do: 'tests', runtimeId, projectId, version, area, tests: null, times: START_RULES.runs, locked, ...(env.triesPrograms(tx.orgId) && { judged: true }),
    ...(before && { before: { version: before.version, digest: before.digest, file: { digest: before.fileDigest!, bytes: before.fileBytes! } } }),
  }, orderId).catch((err: unknown) => {
    // the Runtime went away, or its settings were changed, since the person saw the page
    throw err instanceof ApiError && err.code === 'conflict' ? refuseStep('no_place', err.message) : err
  })
  return (await runOf(env, tx, projectId, made.orderId))!
}

/**
 * The tests that somebody at a Runtime wants again, because the models of an area there are other ones now (CNX-2). They are those that a person starts on
 * the page of the releases: the newest version of the project from which the package comes, in an area for tests of this Runtime. The same one twice orders
 * them once. `message` says what is in the way, for the person there.
 */
export async function runTestsFor(env: TestRunEnv, tx: OrgTx, runtimeId: string, { id, area, ...release }: StudioLinkTestsWanted): Promise<StudioLinkTestsTaken & { problem: StudioLinkTestsProblem | null }> {
  const projectId = await projectOf(tx, runtimeId, release)
  if (projectId === null) return { problem: 'package_unknown' }
  const { version } = await holdProject(tx, projectId)
  if (await runOf(env, tx, projectId, id)) return { problem: null }
  try {
    await runTests(env, tx, FROM_RUNTIME, projectId, { version, runtimeId, area }, id)
    return { problem: null }
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'internal') throw err
    const { reason } = (err.details ?? {}) as { reason?: string }
    return reason === 'tests_running' ? { problem: 'tests_running' } : { problem: 'no_place', message: err.message }
  }
}

export async function stopTests(env: ReleaseEnv, tx: OrgTx, actor: StudioActor, projectId: string, id: string): Promise<StudioTestRun> {
  await openProject(tx, projectId)
  const run = await runOf(env, tx, projectId, id)
  if (!run) throw new ApiError('not_found', 'This project has no such run of its tests.')
  await stopOrder(env, tx, actor, id)
  return (await runOf(env, tx, projectId, id))!
}

const noReport = (message: string): StudioLinkAnswer => ({ failed: 'could_not_run', message })

/** Keeps the report that a Runtime sent. The stored answer names it, because a report has up to 10 MB and stands in a table of its own. */
export const reportKeeper = (env: StudioEnv & Pick<ReleaseEnv, 'encryptForOrg'>): OrderKeeper => async (tx, order, answer) => {
  if ('failed' in answer) return answer
  // the report counts, whatever stands beside it
  const { judged, ...sent } = answer.result as Record<string, unknown>
  const tested = StudioLinkTested.safeParse(sent)
  if (!tested.success) return noReport('The Runtime ran the tests and sent no report.')
  // the person who started them asked for it, and the Runtime did it
  const actor: StudioActor = { ...FROM_RUNTIME, userId: order.createdBy }
  try {
    const { id } = await keepReport(env, tx, actor, order.projectId, { bytes: new TextEncoder().encode(tested.data.report), source: 'runtime', order: { id: order.id, version: order.version, tokenId: order.tokenId } })
    if (judged !== undefined) await keepJudgedRuns(env, tx, order, judged)
    return { result: { report: id } }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return noReport(`The tests ran, and their report cannot be used: ${err.message}`)
  }
}
