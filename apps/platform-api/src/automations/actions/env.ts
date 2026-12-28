/**
 * What SAG-04's actions call outside the automations module (step 5), as one environment so tests give doubles: SAG-01's
 * `createAgentJob` and cancel, HND-02's `startCloudTask` and Stop, SAG-09's chat turn of an `agent_prompt` run (AUTO-1),
 * PLT-09's organisation secrets, and the webhook's transport (`safeFetch` with the system resolver in production).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { StartCloudTaskInput } from '../../handoff/start-cloud-task.ts'
import { startCloudTask } from '../../handoff/start-cloud-task.ts'
import { endRun as endCloudRun, handoffEnv, stopRunnerThread } from '../../handoff/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { actingForOf, agentJobsEnv, cancelAgentJobWith, createAgentJob, observeFinished, stopRunnerJob, type CreateAgentJobInput } from '../../specs/agent-jobs/service.ts'
import { configuredAgentChatEnv } from '../../specs/agent-chat/env.ts'
import {
  cancelAnswer,
  startStoredTurn,
  storeAutomationContinuation,
  storeAutomationTurn,
  type AgentChatTurnStart,
  type AutomationContinuationInput,
  type AutomationTurnInput,
} from '../../specs/agent-chat/service.ts'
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
  /**
   * AUTO-1: SAG-09's chat of the run-as person for an `agent_prompt` run, in the run's transaction (its refusals are
   * `ApiError`s); `startAgentTurn` hands it to the runner once that committed; `cancelAgentTurn` ends its answer
   * `canceled` and tells the runner (true when this call ended it).
   */
  storeAgentTurn(tx: OrgTx, input: AutomationTurnInput): Promise<AgentChatTurnStart>
  /** AUTO-1.2: the run's next turn in its chat once its calls were decided (in the watchdog's transaction). */
  storeAgentContinuation(tx: OrgTx, input: AutomationContinuationInput): Promise<AgentChatTurnStart>
  startAgentTurn(turn: AgentChatTurnStart): Promise<void>
  cancelAgentTurn(orgId: string, messageId: string): Promise<boolean>
  /** PLT-09: organisation secrets by name (a webhook header's `secretRef`). */
  resolveSecrets(tx: OrgTx, names: readonly string[]): Promise<Record<string, string>>
  webhook: WebhookTransport
  /** PLATFORM_PUBLIC_URL, for the link that a webhook's body may give (`event-words.ts`). */
  publicUrl: string
}

/** What the action jobs need: the service's environment, the database and the actions. */
export type AutomationRunEnv = AutomationsEnv & { db: Db; actions: AutomationActionsEnv }

/** SAG-09's configured environment (main.ts sets it where automations run). */
function agentChat() {
  const env = configuredAgentChatEnv()
  if (!env) throw new Error('Ask the agent is not configured in this process (configureAgentChat)')
  return env
}

/** The actions of platform-api: SAG-01's, HND-02's and SAG-09's configured environments (main.ts sets them). */
export function automationActionsOf(deps: Pick<AppDeps, 'keys' | 'config'>): AutomationActionsEnv {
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
    storeAgentTurn: (tx, input) => storeAutomationTurn(agentChat(), tx, input),
    storeAgentContinuation: (tx, input) => storeAutomationContinuation(agentChat(), tx, input),
    startAgentTurn: (turn) => startStoredTurn(agentChat(), turn),
    cancelAgentTurn: (orgId, messageId) => cancelAnswer(agentChat(), orgId, messageId),
    resolveSecrets: (tx, names) => deps.keys.secrets.resolveOrgSecrets(tx, names),
    webhook: {},
    publicUrl: deps.config.publicUrl,
  }
}
