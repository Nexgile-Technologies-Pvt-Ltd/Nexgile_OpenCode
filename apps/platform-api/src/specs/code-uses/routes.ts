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
import { CODE_USES_LIMITS, type CodeUsesAnswer, type SPECS_CODE_USES_ROUTES } from '@nexgile/platform-client'
import type { CodeUsesRequest } from '@nexgile/shared/protocol'
import { callCodeIndex } from '../../code-index/env.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { actorOf, projectResource } from '../http.ts'
import { codeUsesAnswer } from './answer.ts'
import { connectedRepository, machineOf, notAnswered, onDemandFor, startAgent } from './machine.ts'

const QUESTIONS: RateLimitRule = { key: 'user', limit: CODE_USES_LIMITS.requestsPerMinute, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 60 }
/** The runner answers within 1 s where there is no graph yet, and in well under 3 s from one. */
export const USES_TIMEOUT_MS = 10_000

export function codeUsesHandlers(deps: AppDeps): Handlers<typeof SPECS_CODE_USES_ROUTES> {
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
            return { repo, machine: await machineOf(tx, projectId, repo.gitRepositoryId, onDemandFor(deps, orgId)) }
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
        const answer = codeUsesAnswer(raw, { url: (file, line, commit) => codeUrl(repo, file, line, commit), pendingCommit: machine.pendingCommit })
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
        const { state } = await startAgent(deps, { orgId, projectId, userId, name: 'specs.code_uses' })
        return { state }
      },
    },
  }
}
