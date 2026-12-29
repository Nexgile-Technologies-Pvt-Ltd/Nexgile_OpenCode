/**
 * The routes of a project's business map (ONT-6, `STUDIO_MAP_ROUTES`; docs/agents/map-review.md). Every member reads. Who may approve
 * (Owners, Admins and Studio approvers) decides, and whoever may edit the package may add drafts. A project of another organisation is 404.
 */
import type { STUDIO_MAP_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { putChecks } from './checks.ts'
import { compareWith, entriesOfService, putDrafts } from './drafts.ts'
import { readServiceFile, type ServiceFileEnv } from './service-file.ts'
import { approveTogether, decide, mapEntry, mapHistory, mapList, mapReviewers, setMap } from './service.ts'
import { callerOf } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Somebody who only confirms what they know decides about one entry in a second. */
const DECISIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** A file of drafts, or of results, can have thousands of entries. */
const IMPORTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
/** Another choice of operations is another look. */
const LOOKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const DECIDE = { action: 'studio.entry.approve', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the decision (none when nothing changed)' } as const

export function studioMapHandlers(deps: AppDeps): Handlers<typeof STUDIO_MAP_ROUTES> {
  const env = studioEnv(deps)
  const files: ServiceFileEnv = { ...env, db: deps.db, rules: deps.serviceFiles }
  const caller = (ctx: RequestContext) => callerOf(orgScope(ctx).tx, actorOf(ctx).userId, standingIn(ctx))

  return {
    'studio.map.list': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => mapList(orgScope(ctx).tx, params.projectId, { ...standingIn(ctx), userId: actorOf(ctx).userId }, query),
    },
    'studio.map.settings': {
      authz: DECIDE,
      rateLimit: DECISIONS,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => setMap(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
    'studio.map.reviewers': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => mapReviewers(orgScope(ctx).tx, params.projectId),
    },
    'studio.map.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => mapEntry(env, orgScope(ctx).tx, params.projectId, { kind: params.kind, id: params.entryId }, await caller(ctx)),
    },
    'studio.map.history': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => mapHistory(orgScope(ctx).tx, params.projectId, { kind: params.kind, id: params.entryId }, query.before),
    },
    'studio.map.decide': {
      authz: DECIDE,
      rateLimit: DECISIONS,
      audit: OWN_ROWS,
      handle: async (ctx, { params, body }) => decide(env, orgScope(ctx).tx, actorOf(ctx), await caller(ctx), params.projectId, { kind: params.kind, id: params.entryId }, body),
    },
    'studio.map.approve': {
      authz: DECIDE,
      rateLimit: DECISIONS,
      audit: OWN_ROWS,
      handle: async (ctx, { params, body }) => approveTogether(env, orgScope(ctx).tx, actorOf(ctx), await caller(ctx), params.projectId, body),
    },
    'studio.map.drafts': {
      authz: EDIT,
      rateLimit: IMPORTS,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => putDrafts(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, { from: body.from, finds: body.entries, standing: { owner: body.owner, valid: body.valid, time_zone: body.timeZone }, ...(body.only && { only: body.only }) }),
    },
    'studio.map.compare': {
      authz: EDIT,
      rateLimit: LOOKS,
      audit: { none: 'changes nothing: it says what the drafts would change' },
      handle(ctx, { params, body }) {
        const { tx, orgId } = orgScope(ctx)
        // the page that takes in a service compares, and the page that takes in tables
        if (!deps.flags.isEnabled('studio.gaps.cnx', { orgId }) && !deps.flags.isEnabled('studio.gaps.dat', { orgId })) {
          throw new ApiError('feature_disabled', 'Comparing drafts with the business map is not open yet.', { details: { flag: 'studio.gaps.cnx' } })
        }
        return compareWith(env, tx, params.projectId, { from: body.from, finds: body.entries })
      },
    },
    'studio.map.source': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => entriesOfService(orgScope(ctx).tx, params.projectId, query.ref),
    },
    'studio.map.serviceFile': {
      authz: { ...EDIT, transaction: 'authz-only' },
      rateLimit: IMPORTS,
      audit: { none: 'writes its own studio.map.service_file_read row when a file was read' },
      handle: (ctx, { params, body }) => readServiceFile(files, actorOf(ctx), params.orgId, params.projectId, body.address, ctx.signal),
    },
    'studio.map.checks': {
      authz: EDIT,
      rateLimit: IMPORTS,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => putChecks(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
  }
}
