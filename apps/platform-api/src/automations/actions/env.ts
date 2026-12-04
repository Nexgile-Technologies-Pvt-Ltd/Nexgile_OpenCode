/**
 * What SAG-04's actions call outside the automations module (step 5), as one environment so tests give doubles: SAG-01's
 * `createAgentJob` and cancel, HND-02's `startCloudTask` and Stop, PLT-09's organisation secrets, and the webhook's
 * transport (`safeFetch` with the system resolver in production).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { StartCloudTaskInput } from '../../handoff/start-cloud-task.ts'
import { startCloudTask } from '../../handoff/start-cloud-task.ts'
import { endRun as endCloudRun, handoffEnv, stopRunnerThread } from '../../handoff/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { actingForOf, agentJobsEnv, cancelAgentJobWith, createAgentJob, observeFinished, stopRunnerJob, type CreateAgentJobInput } from '../../specs/agent-jobs/service.ts'
import type { AutomationsEnv } from '../service.ts'
import type { WebhookTransport } from './webhook.ts'

export interface AutomationActionsEnv {
  /** SAG-01's `createAgentJob` in the run's transaction (its refusals are `ApiError`s). */
  createAgentJob(tx: OrgTx, input: CreateAgentJobInput): Promise<{ id: string }>
  /** SAG-01's cancel by the automation, and the runner told to stop; true when this call ended the job. */
  cancelAgentJob(orgId: string, jobId: string, automationId: string): Promise<boolean>
  /** HND-02's `startCloudTask` (its own transaction; its refusals are `ApiError`s). */
  startCloudTask(input: StartCloudTaskInput): Promise<{ runId: string }>
  /** HND-02's Stop of a cloud run (`stopped`, `thread_stopped`) and of its thread; true when this call ended it. */
  stopCloudRun(orgId: string, cloudRunId: string): Promise<boolean>
  /** PLT-09: organisation secrets by name (a webhook header's `secretRef`). */
  resolveSecrets(tx: OrgTx, names: readonly string[]): Promise<Record<string, string>>
  webhook: WebhookTransport
}

/** What the action jobs need: the service's environment, the database and the actions. */
export type AutomationRunEnv = AutomationsEnv & { db: Db; actions: AutomationActionsEnv }

/** The actions of platform-api: SAG-01's and HND-02's configured environments (main.ts sets both). */
export function automationActionsOf(deps: Pick<AppDeps, 'keys'>): AutomationActionsEnv {
  return {
    createAgentJob: (tx, input) => createAgentJob(tx, input),
    async cancelAgentJob(orgId, jobId, automationId) {
      const env = agentJobsEnv()
      const { job, stopped } = await env.db.withOrg(orgId, (tx) => cancelAgentJobWith(env, tx, jobId, { automation: automationId }), { name: 'automations.cancel_agent_job' })
      if (!stopped) return false
      observeFinished(env, job)
      // the dispatcher's wait sees the cancel within seconds too; this stops the runner's turn now
      if (job.workspaceId) {
        const target = { orgId: job.orgId, workspaceId: job.workspaceId }
        const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: 'specs-agent', actingFor: actingForOf(job), wake: false, timeoutMs: 10_000 }).catch(() => null)
        await stopRunnerJob(env, job, ws?.id ?? null)
      }
      return true
    },
    startCloudTask: (input) => startCloudTask(input),
    async stopCloudRun(orgId, cloudRunId) {
      const env = handoffEnv()
      const row = await endCloudRun(env, orgId, cloudRunId, { status: 'stopped', errorCode: 'thread_stopped' })
      if (!row) return false
      await stopRunnerThread(env, row)
      return true
    },
    resolveSecrets: (tx, names) => deps.keys.secrets.resolveOrgSecrets(tx, names),
    webhook: {},
  }
}
