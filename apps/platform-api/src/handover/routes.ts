/**
 * The routes of passing on (SGN-9, `HANDOVER_ROUTES`). The organisation's owners and admins (`member.remove`) see and
 * give on what somebody looks after in every project; a project's Owners and Admins (`specs.members.manage`) in theirs.
 * Everybody with a role on a project sees that something of it has nobody (names and counts), for its home page. The
 * things are named as their own pages name them; private chats are no kind of thing here, so nothing names one.
 */
import { HANDOVER_DELETED, type HANDOVER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { standingHere } from '../authz/own-roles.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { OrgStore } from '../modules/orgs/store.ts'
import { actorOf, projectResource, READS, WRITES } from '../specs/http.ts'
import { takeOutOfProject } from '../specs/members.ts'
import { handoverContext } from './index.ts'
import { answerRequest, passOn, peopleWhoLeft, requestsFor, thingsOf } from './service.ts'

const OWN_AUDIT = 'the handover module writes its own audit rows (member.work_passed_on, member.handover_answered, specs.handover.passed_on) in the transaction of each change'
const personOf = (from: string): string | null => (from === HANDOVER_DELETED ? null : from.toLowerCase())
const lower = <G extends { to: string | null }>(groups: readonly G[]): G[] => groups.map((g) => ({ ...g, to: g.to?.toLowerCase() ?? null }))

export function handoverHandlers(deps: AppDeps): Handlers<typeof HANDOVER_ROUTES> {
  const context = (ctx: RequestContext) => handoverContext(deps, ctx.log, actorOf(ctx).meta)
  const organisation = { authz: { action: 'member.remove', orgFrom: 'params.orgId' } } as const
  const project = { authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource } } as const

  return {
    'handover.org.people': {
      ...organisation,
      rateLimit: READS,
      audit: null,
      handle: (ctx) => peopleWhoLeft(orgScope(ctx).tx, { projectId: null }),
    },

    'handover.org.things': {
      ...organisation,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => thingsOf(orgScope(ctx).tx, personOf(params.from), query.left, { projectId: null }),
    },

    'handover.org.passOn': {
      ...organisation,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        return passOn(tx, context(ctx), actorOf(ctx), {
          from: personOf(params.from),
          left: body.left,
          scope: { projectId: null },
          groups: lower(body.groups),
          org: { caller: standingHere(orgScope(ctx)), remove: body.remove ? new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink) : null },
        })
      },
    },

    'handover.project.people': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => peopleWhoLeft(orgScope(ctx).tx, { projectId: params.projectId }),
    },

    'handover.project.things': {
      ...project,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => thingsOf(orgScope(ctx).tx, personOf(params.from), query.left, { projectId: params.projectId }),
    },

    'handover.project.passOn': {
      ...project,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) =>
        passOn(orgScope(ctx).tx, context(ctx), actorOf(ctx), {
          from: personOf(params.from),
          left: body.left,
          scope: { projectId: params.projectId },
          groups: lower(body.groups),
          takeOut: body.remove ? (userId) => takeOutOfProject(deps, ctx, params.projectId, userId) : null,
        }),
    },

    'handover.requests.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: async (ctx) => ({ items: await requestsFor(orgScope(ctx).tx, actorOf(ctx).userId) }),
    },

    'handover.requests.answer': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await answerRequest(orgScope(ctx).tx, context(ctx), actorOf(ctx), params.requestId, body.accept)
        return undefined
      },
    },
  }
}
