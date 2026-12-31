/**
 * Everything connected to a thing (LNK-1), for whoever asks: the route here, and the MCP tool `get_connections` (mcp/tools/get-connections.ts).
 * reader.ts reads it and answer.ts makes the answer; nothing is written.
 *
 * Who asks has a role on the whole project: both callers check `specs.document.read` on it. Every such role reads the
 * project's tests, feedback and files too (`testsActionsOf` and the others say so), so what is left to ask is what a token's scopes
 * and the switches leave of that.
 */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import type { Connections, ConnectionsQuery, SPECS_CONNECTION_ROUTES } from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { feedbackActionsOf } from '../../feedback/authz.ts'
import { knowledgeActionsIn } from '../../knowledge/authz.ts'
import type { Logger } from '../../observability/logger.ts'
import { testsActionsOf } from '../../testing/authz.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { projectResource, READS, traceProject } from '../http.ts'
import { mayReadKnowledge, readerOf, type SourceReader } from '../requirement-sources.ts'
import { answerOf } from './answer.ts'
import { walkConnections, type ConnectionsReader, type WalkOptions } from './reader.ts'
import { parseStart } from './refs.ts'

/** The lowest role on a project: what it may read, everybody whom the caller let in may read. */
const LOWEST = 'viewer'

export interface ConnectionsRequest extends ConnectionsQuery {
  orgId: string
  projectId: string
  /** Who asks; `scopes` where a token leaves out some of what they may read. */
  who: SourceReader
  /** Who a member is in the organisation, null for a guest of the project; left out when the caller does not know it. */
  member?: Who | null
  /** For a file that proves something: only what a person said is a reason, not what was compared and fits. */
  isProof?: true
}

export async function connectionsOf(deps: Pick<AppDeps, 'db' | 'flags' | 'git'>, i: ConnectionsRequest, log: Pick<Logger, 'warn'>): Promise<Connections> {
  const start = parseStart(i.of)
  if (!start) throw new ApiError('validation_failed', 'Name one thing as <kind>:<id>, for example feature:<document id>, criterion:<document id>/1.2 or pull_request:github/<owner>/<name>#12.', { details: [{ path: 'query.of', message: 'names no page, requirement, work item, theme, file, test or pull request' }] })
  const { who } = i
  const mayRead = (action: 'tests.read' | 'feedback.read') => !who.scopes || scopesCover(who.scopes, action)
  const reader: ConnectionsReader = {
    ...who,
    sources: deps.flags.isEnabled('specs.requirement_sources', { orgId: i.orgId, userId: who.userId }),
    reasons: i.isProof !== true && deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId: i.orgId, userId: who.userId }),
    tests: deps.flags.isEnabled('specs.tests', { orgId: i.orgId, userId: who.userId }) && testsActionsOf(LOWEST)!.has('tests.read') && mayRead('tests.read'),
    feedback: feedbackActionsOf(LOWEST)!.has('feedback.read') && mayRead('feedback.read'),
    knowledge: mayReadKnowledge(who),
    ...(i.member === undefined
      ? {}
      : { places: new Map([[i.projectId, knowledgeActionsIn({ kind: 'project', role: LOWEST })!.has('knowledge.read')], [null, knowledgeActionsIn({ kind: 'org', who: i.member })?.has('knowledge.read') ?? false]] as const) }),
  }
  const attempt = (as: ConnectionsReader, options: WalkOptions) => deps.db.withOrg(i.orgId, (tx: OrgTx) => walkConnections(tx, as, i.projectId, start, options), { userId: who.userId, name: 'specs.connections.get' })
  const read = async (as: ConnectionsReader) => {
    try {
      return await attempt(as, { depth: i.depth })
    } catch (error) {
      if (error instanceof ApiError || (isDbUnavailable(error) && error.reason !== 'statement_timeout')) throw error
      // something cannot be read: once more, each part on its own, and the answer names the ones that are missing
      return attempt(as, { depth: i.depth, onFailure: (part, err) => log.warn('A part of the connections could not be read', { event: 'specs.connections.part_failed', part, err }) })
    }
  }
  let walk = await read(reader)
  // BRN-4: the words of a change need the right on its repository; the host is asked outside a transaction
  if (walk.changes !== null && walk.rows.some((r) => r.x?.kind === 'change' && !walk.changes!.has(String(r.x.refId)))) {
    const scope = await personScopeCheck({ db: deps.db, git: deps.git })({ orgId: i.orgId, projectId: i.projectId, userId: who.userId })
    if (scope) walk = await read({ ...reader, opens: scope.readable })
  }
  return answerOf(walk, i)
}

export function connectionHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_CONNECTION_ROUTES, 'specs.connections.get'>> {
  return {
    'specs.connections.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const scope = ctx.org
        return connectionsOf(deps, { ...query, ...params, who: readerOf(ctx.principal), ...(scope ? { member: scope.projectGuest ? null : scope.standing } : {}) }, ctx.log)
      },
    },
  }
}
