/**
 * What uses a table or a routine (DBR-4; the answers are described in packages/platform-client/src/schemas/
 * specs-code-uses.ts):
 *
 * GET  …/spec-projects/:projectId/code-uses?repository=…&symbol=…   specs.codeUses.get     specs.project.view
 * POST …/spec-projects/:projectId/code-uses/start                   specs.codeUses.start   specs.project.view
 *
 * The platform's own index answers where it has the code graph as of the last push (WIS-1). Otherwise the graph is on the volume
 * of the project's agent workspace, so the question goes to its runner as the `code-index` service (`callCodeIndex`), acting for
 * the person, and never wakes it; and where that one has no answer, the platform's graph of an earlier push is better than none. The rows are read in a transaction of their own
 * that is closed while the runner is asked. `start` does what the first message to the agent does: it makes the
 * workspace if the project has none, gives it the project's repositories, and asks it to run, without waiting.
 *
 * Names and paths are the organisation's code: neither the question nor the answer is logged.
 */
import { CODE_USES_LIMITS, type CodeUsesAnswer, type SPECS_CODE_USES_ROUTES } from '@nexgile/platform-client'
import type { CodeUsesRequest } from '@nexgile/shared/protocol'
import { callCodeIndex } from '../../code-index/env.ts'
import { platformHas } from '../../code-index/hosted/search/for-projects.ts'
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
const NO_ANSWER = { state: 'unavailable', reason: 'no_answer' } as const satisfies CodeUsesAnswer
const notReadable = (why: string) => new ApiError('forbidden', 'Your organisation shows code only to people who can open it on the Git host.', { details: { reason: 'repository_not_read', why } })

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
        if (notRead) throw notReadable(notRead.reason)
        const { symbol, match, column, steps, kind, offset } = query
        const question = { symbol, ...(match !== undefined ? { match } : {}), ...(column !== undefined ? { column } : {}), ...(steps !== undefined ? { steps } : {}), ...(kind !== undefined ? { kind } : {}), ...(offset !== undefined ? { offset } : {}), tests: query.tests !== 'false', limit: CODE_USES_LIMITS.pageSize }
        const checked = (raw: unknown, pendingCommit: string | null) => {
          const answer = codeUsesAnswer(raw, { url: (file, line, commit) => codeUrl(repo, file, line, commit), pendingCommit })
          if (!answer) ctx.log.warn('Uses of code came in a form that does not read', { event: 'specs.code_uses.bad_answer', project_id: projectId })
          return answer ?? NO_ANSWER
        }
        const has = (await platformHas(deps, { orgId, projectId, repositoryIds: [repo.gitRepositoryId] })).get(repo.gitRepositoryId)
        const askPlatform = async (): Promise<CodeUsesAnswer | null> => {
          const said = await deps.hostedCode.uses({ orgId, userId }, { repositoryId: repo.gitRepositoryId, ...question })
          // The Git host was asked again, and says something else than a few minutes ago
          if (!said) throw notReadable('no_access')
          if (typeof said.answer === 'string' || said.answer.state !== 'answered') return null
          return checked({ ...said.answer, graph: { ...said.answer.graph, newer: said.answer.graph.newer || !has!.isCurrent } }, null)
        }
        const askMachine = async (): Promise<CodeUsesAnswer> => {
          if ('answer' in machine) return machine.answer
          const request: CodeUsesRequest = { repository: repo.fullName, ...question }
          try {
            return checked(await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:uses', [request], { timeoutMs: USES_TIMEOUT_MS, actingFor: { userId } }), machine.pendingCommit)
          } catch (err) {
            if (!(err instanceof RunnerCallError)) throw err
            return notAnswered(err)
          }
        }
        if (!has?.hasGraph) return askMachine()
        const first = has.isCurrent ? await askPlatform() : null
        if (first) return first
        const second = await askMachine()
        return second.state === 'answered' || has.isCurrent ? second : ((await askPlatform()) ?? second)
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
