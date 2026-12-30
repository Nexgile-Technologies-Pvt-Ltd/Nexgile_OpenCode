/** What a wait for an agent looks at while it waits: whether somebody ended its job, and whether the switch of the agent jobs went off. */
import { isDbUnavailable } from '@nexgile/db'
import type { AgentJobsEnv } from './service.ts'
import { readJob, type AgentJobRow } from './store.ts'

export async function readStatus(env: Pick<AgentJobsEnv, 'db'>, job: Pick<AgentJobRow, 'id' | 'orgId'>): Promise<AgentJobRow | null> {
  return env.db.withOrg(job.orgId, (tx) => readJob(tx, job.id), { name: 'specs.agent_jobs.status' })
}

/** Asks again at each call; the switch at most every `flagPollMs`. `ended`: canceled by someone, or ended by the watchdog. */
export function jobWatch(env: Pick<AgentJobsEnv, 'db' | 'logger' | 'flagEnabled' | 'flagPollMs'>, job: AgentJobRow): () => Promise<'ended' | 'feature_disabled' | null> {
  const flagPollMs = env.flagPollMs ?? 10_000
  let lastFlag = Date.now()
  return async () => {
    let now: AgentJobRow | null
    try {
      now = await readStatus(env, job)
    } catch (err) {
      if (!isDbUnavailable(err)) throw err
      // the agent works on, and its answer must find somebody who waits for it (#1288)
      env.logger.warn('Agent job: its status could not be read; it is asked again', { event: 'specs.agent_job.db_away', job_id: job.id, org_id: job.orgId, reason: err.reason, query: err.queryName })
      return null
    }
    if (!now || now.finishedAt) return 'ended'
    if (Date.now() - lastFlag < flagPollMs) return null
    lastFlag = Date.now()
    return env.flagEnabled('specs.agent_drafting', { orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) }) ? null : 'feature_disabled'
  }
}
