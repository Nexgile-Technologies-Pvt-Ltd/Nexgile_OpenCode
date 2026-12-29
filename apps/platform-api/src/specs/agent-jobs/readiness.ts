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
 * - `feature_disabled`: the organisation uses no AI (Settings > AI, `ai.use.put`);
 * - `no_default_connection`: the AI policy names no default connection, or names one that is gone;
 * - `connection_not_shared`: the default connection is shared with selected workspaces only, and the project's agent
 *   workspace is not one of them (a project without an agent workspace yet is never one of them: the dispatcher makes
 *   the workspace on the first job, so such a connection would not reach it);
 * - `connection_failing`: the connection's last reported error is one of `AGENT_BLOCKING_CONNECTION_ERRORS` (a refused
 *   or expired key, a model the provider does not offer) and was reported less than `AGENT_CONNECTION_RETRY_MS` ago. A
 *   person who replaces the key or edits the models clears it at once. Without that the next turn is a try (#1300): a
 *   provider refuses a good key for some minutes too, and one that is still refused is reported again. An error about a
 *   model counts only from a workspace the agent works in: in anybody else's it was about the model they chose;
 * - `feature_disabled`: the kill switch `specs.agent_drafting` is off (the caller says, `flagOn`). Last, so that the
 *   card names what a person can fix, and Ask the agent (which has a kill switch of its own, `specs.agent_chat`) still
 *   learns whether the connection reaches it.
 * - `guests_off` (SGN-10): the caller is a guest and the organisation lets no guest ask. Said by the route before any of the others,
 *   which a guest is not told: how the organisation connects its AI is not theirs to see.
 *
 * ACC-5: while the platform offers Nexgile's own model to the organisation (`modules/ai-settings/hosted-model.ts`), its
 * owners have not turned it off and its allowed models let one of the platform's through, an organisation with no
 * default connection is ready on it (`hostedModel: 'in_use'`); the dispatcher and Ask the agent then name it in their runner requests. Turned off with nothing else set
 * up: `no_default_connection` with `hostedModel: 'turned_off'`, so the card can say so.
 *
 * Any other reported error (a rate limit, an outage, the network, billing) does not make the agent "not ready": errors
 * are kept until the connection changes, and those may pass by themselves. Readiness hands the error on, for those who
 * may fix it.
 * The facts are read through the AI settings service (`defaultConnectionFacts`): no key data is read.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_BLOCKING_CONNECTION_ERRORS, type AgentNotReadyReason, type AgentReadiness } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { hostedModelState, type HostedModelGate, type HostedModelState } from '../../modules/ai-settings/hosted-model.ts'
import { defaultConnectionFacts, readAiPolicy } from '../../modules/ai-settings/service.ts'

export interface ReadinessFacts {
  /** `specs.agent_drafting` is on for the organisation (and the person). */
  flagOn: boolean
  /** The default shared connection, as `defaultConnectionFacts` reads it for the project's agent workspace. */
  connection: Awaited<ReturnType<typeof defaultConnectionFacts>>
  /** ACC-5: Nexgile's own model for the organisation (read only when there is no default connection). */
  hosted?: HostedModelState
}

/**
 * How long a refused key stops the agent after a workspace reported it. Longer than a runner waits before it reports the
 * same error again (`CONNECTION_ERROR_REPORT_GAP_MS`, 10 minutes), so that a try that fails always stops it anew.
 */
export const AGENT_CONNECTION_RETRY_MS = 15 * 60_000

const BLOCKING: ReadonlySet<string> = new Set(AGENT_BLOCKING_CONNECTION_ERRORS)
const ABOUT_THE_MODEL: ReadonlySet<string> = new Set(['invalid_model', 'model_no_tool_support'])

type LastError = NonNullable<NonNullable<ReadinessFacts['connection']>['lastError']>

const stopsTheAgent = (e: LastError): boolean => BLOCKING.has(e.code) && e.ageMs < AGENT_CONNECTION_RETRY_MS && (e.byAgent || !ABOUT_THE_MODEL.has(e.code))

/** The answer for the facts: the first reason that holds, and the connection's error for those who may fix it. */
export function decideReadiness(facts: ReadinessFacts, canFix: boolean): AgentReadiness {
  const c = facts.connection
  const onHosted = !c && facts.hosted?.inUse === true
  let reason: AgentNotReadyReason | null = null
  if (!c) reason = onHosted ? null : 'no_default_connection'
  else if (!c.reachesWorkspace) reason = 'connection_not_shared'
  else if (c.lastError && stopsTheAgent(c.lastError)) reason = 'connection_failing'
  if (reason === null && !facts.flagOn) reason = 'feature_disabled'
  const hostedModel = onHosted ? ('in_use' as const) : !c && facts.hosted?.offered && !facts.hosted.enabled ? ('turned_off' as const) : null
  return {
    ready: reason === null,
    reason,
    canFix,
    connection: c ? { name: c.name, lastError: canFix && c.lastError ? { code: c.lastError.code, at: c.lastError.at } : null } : null,
    ...(hostedModel ? { hostedModel } : {}),
  }
}

/** The project's agent workspace (null before its first job). */
export async function agentWorkspaceOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const rows = await tx.named('specs.agent_readiness.workspace')<{ workspaceId: string | null }>`
    select agent_workspace_id as "workspaceId" from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return rows[0]?.workspaceId ?? null
}

/** Whether the project's agent can work now, in `tx` (a transaction of the project's organisation). */
export async function agentReadiness(tx: OrgTx, projectId: string, options: { flagOn: boolean; canFix: boolean; hosted?: HostedModelGate | null }): Promise<AgentReadiness> {
  // an organisation without AI is asked to connect none
  if (!(await readAiPolicy(tx)).usesAi) return { ready: false, reason: 'feature_disabled', canFix: false, connection: null }
  const connection = await defaultConnectionFacts(tx, await agentWorkspaceOf(tx, projectId))
  const hosted = connection ? undefined : await hostedModelState(tx, options.hosted)
  return decideReadiness({ flagOn: options.flagOn, connection, ...(hosted ? { hosted } : {}) }, options.canFix)
}

/**
 * 409 `agent_not_ready` (with `details.reason`) when the project's agent has no AI connection it can use. The routes
 * that call it have checked the feature flag themselves, so only the connection is asked here. Answers whether the
 * agent works on Nexgile's own model (ACC-5): the caller then applies its daily cap and names it to the runner.
 */
export async function refuseWhenNotReady(tx: OrgTx, projectId: string, hosted?: HostedModelGate | null): Promise<{ hostedModel: boolean }> {
  const readiness = await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted: hosted ?? null })
  if (!readiness.ready) throw new ApiError('agent_not_ready', undefined, { details: { reason: readiness.reason } })
  return { hostedModel: readiness.hostedModel === 'in_use' }
}
