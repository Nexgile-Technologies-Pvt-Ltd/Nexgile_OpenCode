/**
 * What uses a table or a routine (DBR-4; the answers are described in packages/platform-client/src/schemas/
 * specs-code-uses.ts):
 *
 * GET  …/spec-projects/:projectId/code-uses?repository=…&symbol=…   specs.codeUses.get     specs.project.view
 * POST …/spec-projects/:projectId/code-uses/start                   specs.codeUses.start   specs.project.view
 *
 * The code graph is on the volume of the project's agent workspace, so the question goes to its runner as the `code-index`
 * service (`callCodeIndex`), acting for the person, and never wakes it. The rows are read in a transaction of their own
 * that is closed while the runner is asked. `start` does what the first message to the agent does: it makes the
 * workspace if the project has none, gives it the project's repositories, and asks it to run, without waiting.
 *
 * Names and paths are the organisation's code: neither the question nor the answer is logged.
 */
import { CODE_USES_LIMITS, type CodeUsesAnswer, type SPECS_CODE_USES_ROUTES, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { CodeUsesRequest } from '@nexgile/shared/protocol'
import { callCodeIndex, runnerRefusalOf } from '../../code-index/env.ts'
import { indexRows, workspaceState } from '../../code-index/store.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { runnerProviderNotConfigured, WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { followProjectRepositories, projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { opensOnDemand } from '../agent-jobs/project-repositories.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { actorOf, projectResource } from '../http.ts'
import { codeUsesAnswer } from './answer.ts'

const QUESTIONS: RateLimitRule = { key: 'user', limit: CODE_USES_LIMITS.requestsPerMinute, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 60 }
/** The runner answers within 1 s where there is no graph yet, and in well under 3 s from one. */
export const USES_TIMEOUT_MS = 10_000

interface ConnectedCode {
  gitRepositoryId: string
  provider: SpecsRepositoryProvider
  fullName: string
  htmlUrl: string
  defaultBranch: string | null
  removed: boolean
}

async function connectedRepository(tx: OrgTx, projectId: string, connectionId: string): Promise<ConnectedCode> {
  const [row] = await tx.named('specs.code_uses.repository')<ConnectedCode>`
    select r.id::text as "gitRepositoryId", r.provider, r.full_name as "fullName", ${repositoryUrlSql(tx)} as "htmlUrl", r.default_branch as "defaultBranch",
      r.removed_at is not null as removed
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${connectionId}`
  if (!row) throw new ApiError('not_found', 'The repository is not connected to this project.')
  if (row.removed) throw new ApiError('conflict', 'The repository is no longer reachable.', { details: { reason: 'repository_removed' } })
  return row
}

/** What the project's agent workspace is doing, for one of its repositories; `workspaceId` where it runs with it. */
type Machine = { workspaceId: string; behind: boolean } | { answer: CodeUsesAnswer }

async function machineOf(tx: OrgTx, projectId: string, repositoryId: string, onDemand: boolean): Promise<Machine> {
  const facts = await projectRunnerFacts(tx, projectId, onDemand)
  if (!facts.repositoryIds.includes(repositoryId)) return { answer: { state: 'unavailable', reason: 'too_many_repositories' } }
  const ws = facts.workspaceId ? await workspaceState(tx, facts.workspaceId) : null
  if (!facts.workspaceId || !ws) return { answer: { state: 'asleep' } }
  if (ws.state === 'failed') return { answer: { state: 'unavailable', reason: 'start_failed' } }
  if (ws.desiredState !== 'running') return { answer: { state: 'asleep' } }
  const row = (await indexRows(tx, facts.workspaceId)).find((r) => r.repositoryId === repositoryId)
  if (!row) return { answer: { state: 'not_fetched' } }
  if (ws.state !== 'running') return { answer: { state: 'starting' } }
  return { workspaceId: facts.workspaceId, behind: row.pendingCommit !== null }
}

/** The answer for a runner that did not give one. */
function notAnswered(err: RunnerCallError): CodeUsesAnswer {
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

export function codeUsesHandlers(deps: AppDeps): Handlers<typeof SPECS_CODE_USES_ROUTES> {
  const onDemand = (orgId: string) => opensOnDemand((key, scope) => deps.flags.isEnabled(key, scope), orgId)
  return {
    'specs.codeUses.get': {
      // the runner and, for the person's own access, GitHub are asked: the decision has its own transaction
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: QUESTIONS,
      audit: null,
      async handle(ctx, { params, query }): Promise<CodeUsesAnswer> {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { orgId, projectId } = params
        const { userId } = actorOf(ctx)
        const { repo, machine } = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const repo = await connectedRepository(tx, projectId, query.repository)
            return { repo, machine: await machineOf(tx, projectId, repo.gitRepositoryId, onDemand(orgId)) }
          },
          { userId, name: 'specs.code_uses' },
        )
        const notRead = await repositoryNotRead(deps, { orgId, userId, repositoryId: repo.gitRepositoryId })
        if (notRead) throw new ApiError('forbidden', 'Your organisation shows code only to people who can open it on the Git host.', { details: { reason: 'repository_not_read', why: notRead.reason } })
        if ('answer' in machine) return machine.answer
        const request: CodeUsesRequest = {
          repository: repo.fullName,
          symbol: query.symbol,
          ...(query.match !== undefined ? { match: query.match } : {}),
          ...(query.column !== undefined ? { column: query.column } : {}),
          ...(query.steps !== undefined ? { steps: query.steps } : {}),
          ...(query.kind !== undefined ? { kind: query.kind } : {}),
          ...(query.offset !== undefined ? { offset: query.offset } : {}),
          tests: query.tests !== 'false',
          limit: CODE_USES_LIMITS.pageSize,
        }
        let raw: unknown
        try {
          raw = await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:uses', [request], { timeoutMs: USES_TIMEOUT_MS, actingFor: { userId } })
        } catch (err) {
          if (!(err instanceof RunnerCallError)) throw err
          return notAnswered(err)
        }
        const answer = codeUsesAnswer(raw, { url: (file, line, commit) => codeUrl(repo, file, line, commit), behind: machine.behind })
        if (answer) return answer
        ctx.log.warn('The runner answered uses of code in a form that does not read', { event: 'specs.code_uses.bad_answer', project_id: projectId })
        return { state: 'unavailable', reason: 'no_answer' }
      },
    },

    'specs.codeUses.start': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: STARTS,
      audit: { none: 'the runners module writes workspace.created or workspace.started when something starts' },
      async handle(ctx, { params }) {
        const { orgId, projectId } = params
        const { userId } = actorOf(ctx)
        const { facts, state } = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const facts = await projectRunnerFacts(tx, projectId, onDemand(orgId))
            return { facts, state: facts.workspaceId ? await workspaceState(tx, facts.workspaceId) : null }
          },
          { userId, name: 'specs.code_uses.start' },
        )
        if (facts.repositoryIds.length === 0) throw new ApiError('conflict', 'The project has no connected repository.', { details: { reason: 'no_repository' } })
        try {
          if (facts.workspaceId && state) {
            await followProjectRepositories(deps.runners, deps.logger, orgId, facts.workspaceId, facts, { project_id: projectId })
            await deps.runners.wake(orgId, facts.workspaceId, 'platform_call', { actor: { type: 'user', id: userId } })
            return { state: state.state === 'running' && state.desiredState === 'running' ? 'running' : 'starting' }
          }
          if (!facts.ownerUserId) throw new ApiError('conflict', 'The project has no owner for its agent to work for.', { details: { reason: 'no_project_owner' } })
          const ws = await deps.runners.createAgentWorkspace({ orgId, ownerUserId: facts.ownerUserId, specProjectId: projectId, repositoryIds: facts.repositoryIds, readingRepositoryIds: facts.readingIds })
          await deps.db.withOrg(
            orgId,
            (tx) => tx.named('specs.code_uses.keep_workspace')`
              update spec_projects set agent_workspace_id = ${ws.id} where org_id = ${tx.orgId} and id = ${projectId} and agent_workspace_id is not distinct from ${facts.workspaceId}::uuid`,
            { userId, name: 'specs.code_uses.keep_workspace' },
          )
          return { state: 'starting' }
        } catch (err) {
          if (err instanceof WorkspaceUnavailableError) throw startRefused(err)
          throw err
        }
      },
    },
  }
}
