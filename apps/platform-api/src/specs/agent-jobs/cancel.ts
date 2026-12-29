/** Cancels an agent job in a transaction of its own and stops its runner's turn: for the cancel route (SAG-01), and for what makes a job pointless (DFT-4). */
import { runnerWorkspaceId } from './runner-workspace.ts'
import { actingForOf, cancelAgentJobWith, observeFinished, stopRunnerJob, type AgentJobsEnv } from './service.ts'
import { readJob, type AgentJobRow } from './store.ts'

export async function cancelJobAndStop(env: AgentJobsEnv, orgId: string, jobId: string, by: Parameters<typeof cancelAgentJobWith>[3] & { userId: string }): Promise<AgentJobRow> {
  const { job, stopped } = await env.db.withOrg(orgId, (tx) => cancelAgentJobWith(env, tx, jobId, by), { userId: by.userId, name: 'specs.agent_jobs.cancel' })
  if (!stopped) return job
  observeFinished(env, job)
  // The runner's turn stops now; the dispatcher's wait would also see the cancel within seconds.
  if (job.workspaceId && (job.requestedBy || job.automationId)) {
    const target = { orgId: job.orgId, workspaceId: job.workspaceId }
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: 'specs-agent', actingFor: actingForOf(job), wake: false, timeoutMs: 10_000 }).catch(() => null)
    // what the stopped turn cost stands at the job now
    if (await stopRunnerJob(env, job, ws?.id ?? null)) return (await env.db.withOrg(orgId, (tx) => readJob(tx, jobId), { name: 'specs.agent_jobs.canceled' })) ?? job
  }
  return job
}
