/**
 * CTL-5: what a person misses because of their rights at the Git hosts, the places in workspaces that are closed because of it, and an owner's yes for one of
 * them (packages/platform-client/src/schemas/repository-rights.ts has the routes, docs/cloud/repository-rights.md says it for people).
 *
 * Each person is told what is missing of their own accounts, and never the name of what they may not read. The names are for whoever manages the organisation's
 * connections, who chooses the repositories by them, and for the people of a workspace that holds them.
 */
import type { OrgTx } from '@nexgile/db'
import type { MyRepositoryRights, ROUTES } from '@nexgile/platform-client'
import { z } from 'zod'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { metaOf } from '../git/person/sign-in-handlers.ts'
import type { Who } from '../git/person/service.ts'
import { lockMembership, storedRole } from '../runners/access.ts'
import { workspaceDeletedConflict } from '../runners/errors.ts'
import { getWorkspace, lockWorkspace } from '../runners/store.ts'
import { allowancesOf, allowRepositories, closedForPerson, closedJson, closedPlace, closedPlaces } from './places.ts'
import { isByPerson } from './rule.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each asks the Git hosts anew. */
const LOOKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

/** The last one of a page, by which the next begins. */
const After = z.tuple([z.string().max(200), z.uuid(), z.uuid()])
function afterOf(cursor: string | undefined): { name: string; workspaceId: string; userId: string } | null {
  if (cursor === undefined) return null
  try {
    const [name, workspaceId, userId] = After.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
    return { name, workspaceId, userId }
  } catch {
    throw new ApiError('validation_failed', 'The cursor is not one of this list.', { details: [{ path: 'cursor', message: 'not a cursor of this list' }] })
  }
}

export function repositoryRightsHandlers(deps: AppDeps): {
  'repositoryRights.mine': HandlerDef<Routes['repositoryRights.mine']>
  'repositoryRights.look': HandlerDef<Routes['repositoryRights.look']>
  'repositoryRights.closed': HandlerDef<Routes['repositoryRights.closed']>
  'workspaces.access.allow': HandlerDef<Routes['workspaces.access.allow']>
} {
  const { rights } = deps

  const mine = async (ctx: RequestContext, orgId: string, asked: 'soon' | 'again'): Promise<MyRepositoryRights> => {
    const who: Who = { orgId, userId: actingPerson(ctx) }
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    if (!(await rights.byPerson(orgId))) return { by: 'list', places: [], workspaces: [] }
    await rights.look(who, null, asked)
    const workspaces = await deps.db.withOrg(orgId, (tx) => closedForPerson(tx, who.userId), { userId: who.userId, name: 'repository_rights.mine' })
    return { by: 'person', places: (await rights.problemsOf(who)).map(closedJson), workspaces: workspaces.map(({ id, name, ...at }) => ({ id, name, closed: closedJson(at) })) }
  }

  return {
    'repositoryRights.mine': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => mine(ctx, params.orgId, 'soon'),
    },

    'repositoryRights.look': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: 'the Git hosts are asked again; a workspace that opens or closes because of it has its own row (workspace.access_held, workspace.access_given_back)' },
      handle: (ctx, { params }) => mine(ctx, params.orgId, 'again'),
    },

    'repositoryRights.closed': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const rows = await closedPlaces(tx, { q: query.q, after: afterOf(query.cursor), limit: query.limit + 1 }, rights.since(), rights.gitHubUrl())
        const page = rows.slice(0, query.limit)
        const last = page.at(-1)
        return {
          items: page.map((r) => ({
            workspace: { id: r.workspaceId, name: r.workspaceName }, person: { userId: r.userId, displayName: r.displayName?.slice(0, 200) ?? null, email: r.email }, role: r.role,
            closed: closedJson(r), since: r.heldAt.toISOString(), repositories: r.repositories, allowed: r.allowed,
          })),
          nextCursor: rows.length > page.length && last ? Buffer.from(JSON.stringify([last.workspaceName, last.workspaceId, last.userId]), 'utf8').toString('base64url') : null,
        }
      },
    },

    'workspaces.access.allow': {
      authz: { action: 'workspace.repository.allow', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'writes workspace.repositories_allowed in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const by = actingPerson(ctx)
        const [workspaceId, userId] = [params.workspaceId.toLowerCase(), params.userId.toLowerCase()]
        return deps.db.withOrg(
          params.orgId,
          async (tx: OrgTx) => {
            // the member before the workspace, in the order of a removal (runners/access.ts)
            if (!(await lockMembership(tx, userId))) throw new ApiError('not_found', 'This person is not a member of the organisation.')
            await lockWorkspace(tx, workspaceId)
            const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
            if (!ws || ws.kind !== 'interactive') throw new ApiError('not_found')
            if (!(await isByPerson(tx))) throw new ApiError('conflict', 'Everybody sees the repositories of the list here, so nothing has to be allowed.', { details: { reason: 'by_list' } })
            if (ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') throw workspaceDeletedConflict()
            if (!(await storedRole(tx, workspaceId, userId)) && !(await closedPlace(tx, workspaceId, userId))) throw new ApiError('not_found', 'This person is not on the access list.')
            if (!(await isByPerson(tx))) throw new ApiError('conflict', 'Everybody sees the repositories of the list here, so nothing has to be allowed.', { details: { reason: 'by_list' } })
            const changed = await allowRepositories(tx, { workspaceId, userId, by }, body.repositoryIds, new Date(deps.now()))
            if (!changed) throw new ApiError('not_found', 'A repository of this workspace was not found.')
            if (changed.added.length + changed.removed.length > 0) {
              await deps.auditSink.record(
                { action: 'workspace.repositories_allowed', orgId: tx.orgId, actor: { type: 'user', id: by }, target: { type: 'workspace', id: workspaceId }, outcome: 'success', details: { user_id: userId, ...changed }, ...metaOf(ctx) },
                tx,
              )
            }
            await rights.settleIn(tx, { userId, workspaceId })
            const [closed] = (await closedPlaces(tx, { workspaceId, limit: 1_000 }, rights.since(), rights.gitHubUrl())).filter((r) => r.userId === userId)
            return { allowed: (await allowancesOf(tx, workspaceId, userId)).get(userId) ?? [], closed: closed ? closedJson(closed) : null, repositories: closed?.repositories ?? [] }
          },
          { userId: by, name: 'repository_rights.allow' },
        )
      },
    },
  }
}
