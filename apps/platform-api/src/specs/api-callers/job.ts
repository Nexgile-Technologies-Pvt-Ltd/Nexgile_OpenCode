/**
 * Looks for the callers of an API in the code of the project's connected repositories (IMP-4, job `specs.api_callers.look`):
 * each repository is asked once, on the machine of the project's agent, and what it found is kept.
 *
 * - What is looked for are the routes and field names of the contract as it is now and of what clients have (`last` of
 *   `ContractBase`), so that callers of a route or a field that the spec takes away are found too.
 * - The runner is asked as the `code-index` service and never woken from here. A repository that could not be read is named
 *   (`missing`), and keeps what the last look found in it. For a person who asked with `wake` the job looks again every 15
 *   seconds, for 15 minutes at most, while the machine starts and fetches the code.
 * - No row is held while the runner is asked. Files, routes and names never go into a log line.
 */
import type { ApiLookMissing } from '@nexgile/platform-client'
import { callCodeIndex, CODE_INDEX_AUTOMATION, CODE_INDEX_SERVICE, STATUS_TIMEOUT_MS, type CodeIndexEnv } from '../../code-index/env.ts'
import { ApiError } from '../../http/errors.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { runnerWorkspaceId } from '../agent-jobs/runner-workspace.ts'
import { connectedCode, machineOf, notAnswered, type ConnectedCode, type Machine, type NotAnswered } from '../code-uses/machine.ts'
import type { ContractsEnv } from '../contracts/compare.ts'
import { callsAnswer, type CallsAnswer } from './answer.ts'
import { questionFor, type Question } from './question.ts'
import { openLook, setLookStatus, writeLook, type LookMissing, type LookRepository } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

export const API_LOOK_JOB = 'specs.api_callers.look'
/** The runner reads for 45 s at most, after a wait of 5. */
const LOOK_TIMEOUT_MS = 60_000
const LOOK_AGAIN_MS = 15_000
export const LOOK_WAIT_MS = 15 * 60_000
export const API_LOOK_ATTEMPTS = 80

export interface ApiLookEnv {
  contracts: ContractsEnv
  db: CodeIndexEnv['db']
  logger: CodeIndexEnv['logger']
  runnerCalls: CodeIndexEnv['runnerCalls']
  events: SpecsEventContext
  now: () => number
  enabled: (orgId: string) => boolean
  onDemand: (orgId: string) => boolean
}

const reasonOf = (answer: NotAnswered): ApiLookMissing => {
  if (answer.state === 'no_graph') return 'no_answer'
  if (answer.state !== 'unavailable') return answer.state
  return answer.reason === 'too_many_repositories' || answer.reason === 'start_failed' || answer.reason === 'timeout' || answer.reason === 'old_version' ? answer.reason : 'no_answer'
}
/** What passes by itself once the machine runs. */
const PASSES: readonly ApiLookMissing[] = ['starting', 'not_fetched', 'building']

async function ask(env: ApiLookEnv, orgId: string, look: { askedBy: string | null; projectId: string }, repo: ConnectedCode, machine: Machine, question: Question): Promise<Extract<CallsAnswer, { state: 'answered' }> | ApiLookMissing> {
  if ('answer' in machine) return reasonOf(machine.answer)
  const target = { orgId, workspaceId: machine.workspaceId }
  const actingFor = look.askedBy ? { userId: look.askedBy } : CODE_INDEX_AUTOMATION
  let raw: unknown
  let isUp = false
  try {
    await runnerWorkspaceId(env.runnerCalls, target, { service: CODE_INDEX_SERVICE, actingFor, wake: false, timeoutMs: STATUS_TIMEOUT_MS })
    isUp = true
    raw = await callCodeIndex<unknown>(env, target, 'codebaseIndex:apiCalls', [{ repository: repo.fullName, ...question.request }], { timeoutMs: LOOK_TIMEOUT_MS, actingFor })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    // right after its start a machine does not even say in time which workspace it has: the code was not looked at yet
    return !isUp && err.reason === 'timeout' ? 'starting' : reasonOf(notAnswered(err))
  }
  const answer = callsAnswer(raw, question.routes)
  if (!answer) {
    env.logger.warn('The runner answered who calls an API in a form that does not read', { event: 'specs.api_callers.bad_answer', org_id: orgId, project_id: look.projectId })
    return 'no_answer'
  }
  return answer.state === 'answered' ? answer : answer.state
}

/** `waiting`: the machine was woken and is not ready. `gone`: nobody waits for this look any more. */
export async function lookForCallers(env: ApiLookEnv, orgId: string, lookId: string, documentId: string): Promise<'done' | 'waiting' | 'gone'> {
  const started = env.now()
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const look = await openLook(tx, lookId)
      if (!look) return null
      const repositories = (await connectedCode(tx, look.projectId)).sort((a, b) => compareNames(a.fullName, b.fullName))
      const asked = []
      for (const repo of repositories) asked.push({ repo, machine: repo.removed ? null : await machineOf(tx, look.projectId, repo.gitRepositoryId, env.onDemand(orgId)) })
      return { look, asked }
    },
    { name: 'specs.api_callers.read' },
  )
  if (!read) return 'gone'
  const { look, asked } = read
  let question: Question
  try {
    question = await questionFor(env.contracts, orgId, null, documentId)
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'not_found') throw err
    // the contract is gone: nobody can read the answer
    await env.db.withOrg(orgId, (tx) => setLookStatus(tx, lookId, 'failed', new Date(started)), { name: 'specs.api_callers.gone' })
    return 'gone'
  }

  const missing: LookMissing = []
  const found: Array<Omit<LookRepository, 'readAt'>> = []
  const unread: string[] = []
  let passes = false
  if (asked.length === 0) missing.push({ reason: 'no_repository', repository: null })
  else if (question.routes.length === 0) missing.push({ reason: 'no_routes', repository: null })
  // one after the other: the project's repositories are on one machine
  else for (const { repo, machine } of asked) {
    const got = machine ? await ask(env, orgId, look, repo, machine, question) : 'repository_removed'
    if (typeof got !== 'string') {
      found.push({ gitRepositoryId: repo.gitRepositoryId, fullName: repo.fullName, ...got, asked: question.routes })
      continue
    }
    missing.push({ reason: got, repository: repo.fullName })
    if (machine) unread.push(repo.gitRepositoryId)
    passes ||= PASSES.includes(got)
  }
  if (look.wake && passes && started - look.askedAt.getTime() < LOOK_WAIT_MS) {
    await env.db.withOrg(orgId, (tx) => setLookStatus(tx, lookId, 'waiting', new Date(started)), { name: 'specs.api_callers.waiting' })
    return 'waiting'
  }

  const calls = found.reduce((n, r) => n + r.calls.length + r.more, 0)
  const written = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await openLook(tx, lookId))) return false
      await writeLook(tx, look, { at: new Date(env.now()), surfaceKey: question.key, missing, repositories: found, unread })
      await recordSpecsEvent(tx, env.events, {
        projectId: look.projectId,
        verb: 'specs.api_callers.found',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        source: 'system',
        data: { project_id: look.projectId, repositories: found.length, missing: missing.length, calls },
      })
      return true
    },
    { name: 'specs.api_callers.write' },
  )
  if (!written) return 'gone'
  env.logger.info('The callers of an API were looked for', { event: 'specs.api_callers.found', org_id: orgId, project_id: look.projectId, routes: question.routes.length, repositories: found.length, missing: missing.length, calls, duration_ms: Math.round(env.now() - started) })
  return 'done'
}

export function registerApiCallerJobs(registry: JobRegistry, env: () => ApiLookEnv): void {
  if (registry.has(API_LOOK_JOB)) return
  registry.register(API_LOOK_JOB, {
    samplePayload: { lookId: '00000000-0000-4000-8000-000000000001', documentId: '00000000-0000-4000-8000-000000000002', askedAt: 1_800_000_000_000 },
    maxAttempts: API_LOOK_ATTEMPTS,
    async handler(payload, ctx) {
      const { lookId, documentId, askedAt } = payload
      const { orgId } = ctx
      if (!orgId || typeof lookId !== 'string' || typeof documentId !== 'string' || typeof askedAt !== 'number') return
      const e = env()
      const fail = () => e.db.withOrg(orgId, (tx) => setLookStatus(tx, lookId, 'failed', new Date(e.now())), { name: 'specs.api_callers.failed' })
      if (!e.enabled(orgId)) return void (await fail())
      let outcome
      try {
        outcome = await lookForCallers(e, orgId, lookId, documentId)
      } catch (err) {
        // tried again for as long as a person may wait; then they are told
        if (e.now() - askedAt < LOOK_WAIT_MS && ctx.attempt < ctx.maxAttempts) throw err
        await fail()
        e.logger.error('The callers of an API could not be looked for', { event: 'specs.api_callers.failed', org_id: orgId, error: err instanceof Error ? err.name : 'unknown' })
        return
      }
      if (outcome === 'waiting') throw new RetryJobAt(new Date(e.now() + LOOK_AGAIN_MS), 'the machine of the agent is not ready yet')
    },
  })
}
