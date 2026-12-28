/**
 * The tests of a draft in a connected Runtime (STU-8, #1470, docs/agents/studio-releases.md). Studio orders them for one version of a
 * project, and keeps the report that comes back as if somebody had added it: nothing in it is believed because a Runtime sent it.
 *
 * One run at a time for a project. The report belongs to the version that ran, also when the project was changed meanwhile.
 */
import type { OrgTx } from '@nexgile/db'
import { StudioLinkTested, type StudioLinkAnswer } from '@nexgile/agent-spec/studio-link'
import { START_RULES } from '@nexgile/agent-spec/test-report'
import type { StudioTestRun } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { makeOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { casesAsTests } from '../tests/service.ts'
import { refuseStep, type ReleaseEnv } from './env.ts'
import { keepReport } from './service.ts'
import { findRelease, publishedOf } from './store.ts'
import { lastRun, runOf } from './test-runs-view.ts'

const isOpen = ({ state }: StudioTestRun): boolean => state === 'waiting' || state === 'running'

export async function runTests(env: ReleaseEnv, tx: OrgTx, actor: StudioActor, projectId: string, { version, runtimeId, area }: { version: number; runtimeId: string; area: string }): Promise<StudioTestRun> {
  const project = await holdProject(tx, projectId)
  if (version !== project.version) throw refuseStep('newer_version', 'Somebody changed the project meanwhile. Look at what is new, then start the tests again.', { version: project.version })
  const last = await lastRun(env, tx, projectId)
  if (last && isOpen(last)) throw refuseStep('tests_running', `The tests of version ${last.version} run already. Wait for them, or stop them.`, { testRun: last })
  const { locked } = await casesAsTests(tx, project)
  const published = (await publishedOf(tx, projectId)).at(-1)
  const before = published && (await findRelease(tx, projectId, published.id))
  const { orderId } = await makeOrder(env, tx, actor, {
    do: 'tests', runtimeId, projectId, version, area, tests: null, times: START_RULES.runs, locked,
    ...(before && { before: { version: before.version, digest: before.digest, file: { digest: before.fileDigest!, bytes: before.fileBytes! } } }),
  }).catch((err: unknown) => {
    // the Runtime went away, or its settings were changed, since the person saw the page
    throw err instanceof ApiError && err.code === 'conflict' ? refuseStep('no_place', err.message) : err
  })
  return (await runOf(env, tx, projectId, orderId))!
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
export const reportKeeper = (env: StudioEnv): OrderKeeper => async (tx, order, answer) => {
  if ('failed' in answer) return answer
  const tested = StudioLinkTested.safeParse(answer.result)
  if (!tested.success) return noReport('The Runtime ran the tests and sent no report.')
  // the person who started them asked for it, and the Runtime did it
  const actor: StudioActor = { userId: order.createdBy, audit: { type: 'system', id: 'studio-link' }, meta: { requestId: null, ip: null, userAgent: null } }
  try {
    const { id } = await keepReport(env, tx, actor, order.projectId, { bytes: new TextEncoder().encode(tested.data.report), source: 'runtime', order: { id: order.id, version: order.version, tokenId: order.tokenId } })
    return { result: { report: id } }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return noReport(`The tests ran, and their report cannot be used: ${err.message}`)
  }
}
