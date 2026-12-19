/**
 * ACC-2: whether a project's agent can work, asked before a job or a chat turn is queued, and by the web app before
 * anyone presses Draft with agent.
 *
 * Agent jobs and Ask the agent run in the project's agent workspace on the organisation's default shared AI connection
 * (WEB-17, `docs/specs/agent-jobs.md` "What the agent sees and keeps"). Without one, every turn failed with
 * `turn_failed` after the runner had been woken; now the routes answer 409 `agent_not_ready` and queue nothing, and a
 * job an automation queued ends `refused` / `no_ai_connection` before the dispatcher wakes a runner.
 *
 * The reasons (`AGENT_NOT_READY_REASONS`), first match wins:
 * - `no_default_connection`: the AI policy names no default connection, or names one that is gone;
 * - `connection_not_shared`: the default connection is shared with selected workspaces only, and the project's agent
 *   workspace is not one of them (a project without an agent workspace yet is never one of them: the dispatcher makes
 *   the workspace on the first job, so such a connection would not reach it);
 * - `connection_failing`: the connection's last reported error is one of `AGENT_BLOCKING_CONNECTION_ERRORS` (a refused
 *   or expired key, a model the provider does not offer), which fails every turn until a person replaces the key or
 *   edits the models, and that change clears the error;
 * - `feature_disabled`: the kill switch `specs.agent_drafting` is off (the caller says, `flagOn`). Last, so that the
 *   card names what a person can fix, and Ask the agent (which has a kill switch of its own, `specs.agent_chat`) still
 *   learns whether the connection reaches it.
 *
 * Any other reported error (a rate limit, an outage, the network, billing) does not make the agent "not ready": errors
 * are kept until the connection changes, and those may pass by themselves. Readiness hands the error on, for those who
 * may fix it.
 * The facts are read through the AI settings service (`defaultConnectionFacts`): no key data is read.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_BLOCKING_CONNECTION_ERRORS, type AgentNotReadyReason, type AgentReadiness } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { defaultConnectionFacts } from '../../modules/ai-settings/service.ts'

export interface ReadinessFacts {
  /** `specs.agent_drafting` is on for the organisation (and the person). */
  flagOn: boolean
  /** The default shared connection, as `defaultConnectionFacts` reads it for the project's agent workspace. */
  connection: Awaited<ReturnType<typeof defaultConnectionFacts>>
}

const BLOCKING: ReadonlySet<string> = new Set(AGENT_BLOCKING_CONNECTION_ERRORS)

/** The answer for the facts: the first reason that holds, and the connection's error for those who may fix it. */
export function decideReadiness(facts: ReadinessFacts, canFix: boolean): AgentReadiness {
  const c = facts.connection
  let reason: AgentNotReadyReason | null = null
  if (!c) reason = 'no_default_connection'
  else if (!c.reachesWorkspace) reason = 'connection_not_shared'
  else if (c.lastError && BLOCKING.has(c.lastError.code)) reason = 'connection_failing'
  else if (!facts.flagOn) reason = 'feature_disabled'
  return {
    ready: reason === null,
    reason,
    canFix,
    connection: c ? { name: c.name, lastError: canFix ? c.lastError : null } : null,
  }
}

/** The project's agent workspace (null before its first job). */
export async function agentWorkspaceOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const rows = await tx.named('specs.agent_readiness.workspace')<{ workspaceId: string | null }>`
    select agent_workspace_id as "workspaceId" from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return rows[0]?.workspaceId ?? null
}

/** Whether the project's agent can work now, in `tx` (a transaction of the project's organisation). */
export async function agentReadiness(tx: OrgTx, projectId: string, options: { flagOn: boolean; canFix: boolean }): Promise<AgentReadiness> {
  const connection = await defaultConnectionFacts(tx, await agentWorkspaceOf(tx, projectId))
  return decideReadiness({ flagOn: options.flagOn, connection }, options.canFix)
}

/**
 * 409 `agent_not_ready` (with `details.reason`) when the project's agent has no AI connection it can use. The routes
 * that call it have checked the feature flag themselves, so only the connection is asked here.
 */
export async function refuseWhenNotReady(tx: OrgTx, projectId: string): Promise<void> {
  const readiness = await agentReadiness(tx, projectId, { flagOn: true, canFix: false })
  if (!readiness.ready) throw new ApiError('agent_not_ready', undefined, { details: { reason: readiness.reason } })
}
