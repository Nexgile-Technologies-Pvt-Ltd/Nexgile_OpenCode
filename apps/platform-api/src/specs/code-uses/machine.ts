/**
 * The project's agent workspace, where the code graph is (DBR-4, IMP-1): whether it can be asked about one of the
 * project's repositories, how a runner that gave no answer is told, and starting it for a person who asked.
 *
 * Rows are read in the caller's transaction, which is closed while the runner is asked.
 */
import type { CodeUsesAnswer, SpecsRepositoryProvider } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { runnerRefusalOf } from '../../code-index/env.ts'
import { indexRows, workspaceState } from '../../code-index/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { runnerProviderNotConfigured, WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { followProjectRepositories, projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import { narrowFacts, type PersonScope } from '../agent-jobs/person-scope.ts'
import { opensOnDemand } from '../agent-jobs/project-repositories.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'

/** Whether the project's repositories past the first ones are opened on demand (RPO-5.1). */
export const onDemandFor = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => opensOnDemand((key, scope) => deps.flags.isEnabled(key, scope), orgId)

/** Why nothing can be answered now. */
export type NotAnswered = Exclude<CodeUsesAnswer, { state: 'answered' }>

export interface ConnectedCode {
  gitRepositoryId: string
  provider: SpecsRepositoryProvider
  fullName: string
  htmlUrl: string
  defaultBranch: string | null
  removed: boolean
}

/** The project's connected repositories, or the one of a connection, in the order they were connected. */
export function connectedCode(tx: OrgTx, projectId: string, connectionId: string | null = null): Promise<ConnectedCode[]> {
  return tx.named('specs.code_uses.repository')<ConnectedCode>`
    select r.id::text as "gitRepositoryId", r.provider, r.full_name as "fullName", ${repositoryUrlSql(tx)} as "htmlUrl", r.default_branch as "defaultBranch",
      r.removed_at is not null as removed
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and (${connectionId}::uuid is null or c.id = ${connectionId}::uuid)
    order by c.created_at, c.id`
}

export async function connectedRepository(tx: OrgTx, projectId: string, connectionId: string): Promise<ConnectedCode> {
  const [row] = await connectedCode(tx, projectId, connectionId)
  if (!row) throw new ApiError('not_found', 'The repository is not connected to this project.')
  if (row.removed) throw new ApiError('conflict', 'The repository is no longer reachable.', { details: { reason: 'repository_removed' } })
  return row
}

/** What the project's agent workspace is doing, for one of its repositories; `workspaceId` where it runs with it. */
export type Machine = { workspaceId: string; /** The last push that its machine did not tell about, which it may have read since. */ pendingCommit: string | null } | { answer: NotAnswered }

export async function machineOf(tx: OrgTx, projectId: string, repositoryId: string, onDemand: boolean): Promise<Machine> {
  const facts = await projectRunnerFacts(tx, projectId, onDemand)
  if (!facts.repositoryIds.includes(repositoryId)) return { answer: { state: 'unavailable', reason: 'too_many_repositories' } }
  const ws = facts.workspaceId ? await workspaceState(tx, facts.workspaceId) : null
  if (!facts.workspaceId || !ws) return { answer: { state: 'asleep' } }
  if (ws.state === 'failed') return { answer: { state: 'unavailable', reason: 'start_failed' } }
  if (ws.desiredState !== 'running') return { answer: { state: 'asleep' } }
  const row = (await indexRows(tx, facts.workspaceId)).find((r) => r.repositoryId === repositoryId)
  if (!row) return { answer: { state: 'not_fetched' } }
  if (ws.state !== 'running') return { answer: { state: 'starting' } }
  return { workspaceId: facts.workspaceId, pendingCommit: row.pendingCommit }
}

/** The answer for a runner that did not give one. */
export function notAnswered(err: RunnerCallError): NotAnswered {
  // it still fetches the repositories: the first clone of a big one takes minutes
  if (err.detail === 'starting') return { state: 'starting' }
  if (err.reason === 'timeout') return { state: 'unavailable', reason: 'timeout' }
  if (err.reason === 'workspace_unavailable') return { state: 'starting' }
  // a runner from before DBR-4 has no such channel, or its list of what the service may call is older
  if (err.reason === 'refused' && (err.detail === 'CHANNEL_NOT_FOUND' || err.detail === 'NOT_OFFERED_IN_CLOUD')) return { state: 'unavailable', reason: 'old_version' }
  // it has not read the workspace's new list of repositories yet
  if (runnerRefusalOf(err) === 'unknown_repository') return { state: 'starting' }
  return { state: 'unavailable', reason: 'no_answer' }
}

/** A workspace that may not start, as the route answers it. */
function startRefused(err: WorkspaceUnavailableError): ApiError {
  if (err.cause instanceof ApiError) return err.cause
  if (err.reason === 'no_provider') return runnerProviderNotConfigured()
  return new ApiError('unavailable', "The project's agent cannot start now.", { details: { reason: `workspace_${err.reason}` } })
}

export interface AgentStart {
  orgId: string
  projectId: string
  userId: string
  /** What the statements are called. */
  name: 'specs.code_uses' | 'specs.impact' | 'specs.api_callers' | 'specs.code_repositories' | 'specs.past_work' | 'specs.rule_reasons'
  /** BRN-4: what the person may have the agent read (`personScopeCheck`): the workspace of those repositories starts. */
  scope?: PersonScope | null
}

/**
 * Asks the project's agent workspace to run, without waiting, as the first message to the agent does: makes one when the
 * project has none, and gives it the project's repositories.
 */
export async function startAgent(deps: Pick<AppDeps, 'db' | 'flags' | 'runners' | 'logger'>, { orgId, projectId, userId, name, scope = null }: AgentStart): Promise<{ state: 'running' | 'starting'; workspaceId: string }> {
  const { facts, state } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const facts = narrowFacts(await projectRunnerFacts(tx, projectId, onDemandFor(deps, orgId)), scope)
      return { facts, state: facts.workspaceId ? await workspaceState(tx, facts.workspaceId) : null }
    },
    { userId, name: `${name}.start` },
  )
  if (facts.repositoryIds.length === 0) throw new ApiError('conflict', 'The project has no connected repository.', { details: { reason: 'no_repository' } })
  try {
    if (facts.workspaceId && state && (facts.accessKey || (await followProjectRepositories(deps.runners, deps.logger, orgId, facts.workspaceId, facts, { project_id: projectId })))) {
      await deps.runners.wake(orgId, facts.workspaceId, 'platform_call', { actor: { type: 'user', id: userId } })
      return { state: state.state === 'running' && state.desiredState === 'running' ? 'running' : 'starting', workspaceId: facts.workspaceId }
    }
    if (!facts.ownerUserId) throw new ApiError('conflict', 'The project has no owner for its agent to work for.', { details: { reason: 'no_project_owner' } })
    const ws = await deps.runners.createAgentWorkspace({ orgId, ownerUserId: facts.ownerUserId, specProjectId: projectId, repositoryIds: facts.repositoryIds, readingRepositoryIds: facts.readingIds, ...(facts.accessKey ? { accessKey: facts.accessKey } : {}) })
    if (facts.accessKey) {
      // the workspace of these repositories may be there already
      const had = await deps.db.withOrg(orgId, (tx) => workspaceState(tx, ws.id), { userId, name: `${name}.start_state` })
      await deps.runners.wake(orgId, ws.id, 'platform_call', { actor: { type: 'user', id: userId } })
      return { state: had?.state === 'running' && had.desiredState === 'running' ? 'running' : 'starting', workspaceId: ws.id }
    }
    await deps.db.withOrg(
      orgId,
      (tx) => tx.named('specs.code_uses.keep_workspace')`
        update spec_projects set agent_workspace_id = ${ws.id} where org_id = ${tx.orgId} and id = ${projectId} and agent_workspace_id is not distinct from ${facts.workspaceId}::uuid`,
      { userId, name: `${name}.keep_workspace` },
    )
    return { state: 'starting', workspaceId: ws.id }
  } catch (err) {
    if (err instanceof WorkspaceUnavailableError) throw startRefused(err)
    throw err
  }
}
