/**
 * The routes of who may see and change a project of Studio (ORG-1, `STUDIO_ACCESS_ROUTES`; docs/agents/project-members.md). Whoever sees a
 * project sees who else does. Whoever manages it changes that. Owners and Admins look after the groups, and find the projects that are shut to them.
 */
import type { STUDIO_ACCESS_ROUTES, STUDIO_ONE_PERSON_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { standingHere } from '../../authz/own-roles.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { mainOf } from '../branches/store.ts'
import { actorOf } from '../projects/routes.ts'
import { addPerson, createGroup, deleteGroup, findForGroup, getGroup, listGroups, removePerson, updateGroup } from './groups.ts'
import { listPeople, personAccess, personProjects } from './one-person.ts'
import { accessSettings, add, change, find, letIn, remove, setWhoSees, shutProjects, updateSettings, viewAccess, type AccessActor, type AccessEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const SHARE = { action: 'studio.project.share', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.people.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const by = (ctx: RequestContext): AccessActor => ({ ...actorOf(ctx), standing: standingHere(orgScope(ctx)) })
/** Who sees a project is said for all its branches at once (BLD-8). One that is not there is refused by whoever opens it. */
const whole = async (ctx: RequestContext, projectId: string): Promise<string> => (await mainOf(orgScope(ctx).tx, projectId)) ?? projectId

export function studioAccessHandlers(deps: AppDeps): Handlers<typeof STUDIO_ACCESS_ROUTES & typeof STUDIO_ONE_PERSON_ROUTES> {
  const env: AccessEnv = { audit: deps.auditSink, now: deps.now, notifier: deps.notifier }
  return {
    'studio.access.get': { authz: VIEW, rateLimit: READS, audit: null, handle: async (ctx, { params }) => viewAccess(orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId)) },
    'studio.access.open': { authz: SHARE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, body }) => setWhoSees(env, orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId), body) },
    'studio.access.find': { authz: SHARE, rateLimit: READS, audit: null, handle: async (ctx, { params, query }) => find(orgScope(ctx).tx, await whole(ctx, params.projectId), query.q) },
    'studio.access.add': { authz: SHARE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, body }) => add(env, orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId), body) },
    'studio.access.change': { authz: SHARE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, body }) => change(env, orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId), params.entryId, body) },
    'studio.access.remove': {
      authz: SHARE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        await remove(env, orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId), params.entryId, body?.reason)
        return undefined
      },
    },
    'studio.access.settings': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => accessSettings(orgScope(ctx).tx) },
    'studio.access.updateSettings': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => updateSettings(env, orgScope(ctx).tx, by(ctx), body) },
    'studio.access.shut': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { query }) => shutProjects(env, orgScope(ctx).tx, by(ctx), query) },
    'studio.access.letIn': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, body }) => letIn(env, orgScope(ctx).tx, by(ctx), await whole(ctx, params.projectId), body) },
    'studio.access.people': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { query }) => listPeople(orgScope(ctx).tx, query) },
    'studio.access.person': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params }) => personAccess(orgScope(ctx).tx, params.userId) },
    'studio.access.personProjects': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => personProjects(orgScope(ctx).tx, params.userId, query) },
    'studio.groups.list': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { query }) => listGroups(orgScope(ctx).tx, query) },
    'studio.groups.create': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => createGroup(env, orgScope(ctx).tx, by(ctx), body) },
    'studio.groups.get': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => getGroup(orgScope(ctx).tx, params.groupId, query) },
    'studio.groups.find': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => findForGroup(orgScope(ctx).tx, params.groupId, query.q) },
    'studio.groups.update': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => updateGroup(env, orgScope(ctx).tx, by(ctx), params.groupId, body) },
    'studio.groups.delete': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        await deleteGroup(env, orgScope(ctx).tx, by(ctx), params.groupId, body?.reason)
        return undefined
      },
    },
    'studio.groups.add': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => addPerson(env, orgScope(ctx).tx, by(ctx), params.groupId, params.userId, body?.reason) },
    'studio.groups.remove': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        await removePerson(env, orgScope(ctx).tx, by(ctx), params.groupId, params.userId, body?.reason)
        return undefined
      },
    },
  }
}
