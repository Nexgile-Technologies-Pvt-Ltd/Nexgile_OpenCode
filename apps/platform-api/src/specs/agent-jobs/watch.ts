/** What a wait for an agent looks at while it waits: whether somebody ended its job, and whether the switch of the agent jobs went off. */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { isReadOnly } from '../authz.ts'
import { agentJobKind, type AgentJobsEnv } from './service.ts'
import { readJob, type AgentJobRow } from './store.ts'

/** DPH-5: the wait of one instance for a job that asks several times (turns.ts): its `runner_session_id`, which names no session. */
export const turnsSession = (dispatch: { jobId: string; attempt: number }): string => `turns:${dispatch.jobId}:${dispatch.attempt}`
export const isOfTurns = (job: Pick<AgentJobRow, 'runnerSessionId'>): boolean => job.runnerSessionId?.startsWith('turns:') === true

export async function readStatus(env: Pick<AgentJobsEnv, 'db'>, job: Pick<AgentJobRow, 'id' | 'orgId'>): Promise<AgentJobRow | null> {
  return env.db.withOrg(job.orgId, (tx) => readJob(tx, job.id), { name: 'specs.agent_jobs.status' })
}

/** RPL-9: whether the job may still work in its project: once the project's system was switched off, only one that writes nothing into it. */
export async function worksOn(tx: OrgTx, job: Pick<AgentJobRow, 'kind' | 'projectId'>): Promise<boolean> {
  return agentJobKind(job.kind)?.writesNothing === true || !(await isReadOnly(tx, job.projectId))
}

/** When its turn began, for the wait that began with it: another instance that goes on with the job writes a new one. */
export const startOf = (job: Pick<AgentJobRow, 'startedAt'>): string => job.startedAt?.toISOString() ?? ''

/**
 * Asks again at each call; the switch at most every `flagPollMs`. `ended`: canceled by someone, ended by the watchdog, or (a job that asks
 * several times) another instance works on it, because this one gave no sign of life for too long. `handed_on`: the same for a job with one
 * turn, which the other instance joins, so that it must not be stopped. `project_read_only`: the project's system was switched off meanwhile.
 */
export function jobWatch(env: Pick<AgentJobsEnv, 'db' | 'logger' | 'flagEnabled' | 'flagPollMs'>, job: AgentJobRow): () => Promise<'ended' | 'handed_on' | 'feature_disabled' | 'project_read_only' | null> {
  const flagPollMs = env.flagPollMs ?? 10_000
  let lastFlag = Date.now()
  return async () => {
    let now: AgentJobRow | null
    let works: boolean
    try {
      ;({ now, works } = await env.db.withOrg(job.orgId, async (tx) => ({ now: await readJob(tx, job.id), works: await worksOn(tx, job) }), { name: 'specs.agent_jobs.status' }))
    } catch (err) {
      if (!isDbUnavailable(err)) throw err
      // the agent works on, and its answer must find somebody who waits for it (#1288)
      env.logger.warn('Agent job: its status could not be read; it is asked again', { event: 'specs.agent_job.db_away', job_id: job.id, org_id: job.orgId, reason: err.reason, query: err.queryName })
      return null
    }
    if (!now || now.finishedAt || (isOfTurns(job) && now.runnerSessionId !== job.runnerSessionId)) return 'ended'
    if (!isOfTurns(job) && startOf(now) !== startOf(job)) return 'handed_on'
    if (!works) return 'project_read_only'
    if (Date.now() - lastFlag < flagPollMs) return null
    lastFlag = Date.now()
    return env.flagEnabled('specs.agent_drafting', { orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) }) ? null : 'feature_disabled'
  }
}
