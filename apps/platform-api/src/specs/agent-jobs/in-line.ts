/**
 * TIM-4: an agent job whose workspace cannot run now, because all are busy, waits in line (modules/runners/line/). It stays `queued` meanwhile, so it
 * takes none of the places of the jobs that work at once, and is dispatched again when it has a workspace.
 */
import type { OrgTx } from '@nexgile/db'
import { jobSubject, placeOrRest, timeSinceLine, type Place } from '../../modules/runners/line/work.ts'
import { agentJobKind, DISPATCH_JOB, DISPATCH_MAX_ATTEMPTS, type AgentJobsEnv } from './service.ts'
import type { AgentJobRow } from './store.ts'

/** A place for the job, or null: it waits, and this dispatch is over. Rejects when its workspace may not start at all. */
export async function placeForJob(env: AgentJobsEnv, job: AgentJobRow, workspaceId: string): Promise<Place | null> {
  return placeOrRest(
    { ...env, line: env.runners.line },
    job.orgId,
    workspaceId,
    {
      subject: jobSubject(job.id),
      kind: agentJobKind(job.kind)?.takesSources ? 'draft' : 'review',
      rank: job.source === 'person' ? 2 : 3,
      userId: job.requestedBy,
      projectId: job.projectId,
      // it may have waited already, for the other jobs of the organisation
      since: job.createdAt,
      // a number that no earlier wait of the job used: the dedupe keys of its next waits and of its watchdog follow from it
      resume: { kind: DISPATCH_JOB, payload: { jobId: job.id, wait: Math.floor(env.now() / 1000) }, maxAttempts: DISPATCH_MAX_ATTEMPTS },
      reason: 'platform_call',
      actor: { type: 'system', id: 'platform:specs-agent' },
    },
    async (tx) => (await tx.named('specs.agent_jobs.waits_in_line')`update agent_jobs set status = 'queued' where id = ${job.id} and org_id = ${tx.orgId} and status = 'dispatched' returning id`).length > 0,
  )
}

/** The time of a job that waited counts from its place: 0 for one that did not. */
export async function placeSince(tx: OrgTx, job: Pick<AgentJobRow, 'id'>, now: Date): Promise<number> {
  return (await timeSinceLine(tx, jobSubject(job.id), now))?.getTime() ?? 0
}
