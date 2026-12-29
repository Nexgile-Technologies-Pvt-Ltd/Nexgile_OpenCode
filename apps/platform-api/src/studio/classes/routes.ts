/**
 * The routes of the marked cases of a step (FLW-6, `STUDIO_CLASS_ROUTES`; docs/agents/scores.md#are-the-scores-right), behind the switch
 * `studio.gaps.flw`. Whoever sees the project reads them. Whoever may change the package adds and marks cases, and measures.
 */
import type { STUDIO_CLASS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { addCases, type ClassEnv, deleteCases, getCase, getCases, listSteps, markCase, takeCases } from './cases.ts'
import { startMeasuring, stopMeasuring } from './measure.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Somebody who marks cases with the keyboard does one after the other. No route that changes something takes more from one person. */
const MARKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each one asks a model up to some thousand times. */
const MEASURES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioClassHandlers(deps: AppDeps): Handlers<typeof STUDIO_CLASS_ROUTES> {
  const env: ClassEnv = {
    ...studioEnv(deps),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.classes.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => listSteps(orgScope(ctx).tx, params.projectId) },
    'studio.classes.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getCases(env, orgScope(ctx).tx, params) },
    'studio.classes.add': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => addCases(env, orgScope(ctx).tx, actorOf(ctx), params, body) },
    'studio.classes.case': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getCase(env, orgScope(ctx).tx, params, params.caseId) },
    'studio.classes.mark': { authz: EDIT, rateLimit: MARKS, audit: OWN_ROWS, handle: (ctx, { params, body }) => markCase(env, orgScope(ctx).tx, actorOf(ctx), params, params.caseId, body) },
    'studio.classes.delete': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => deleteCases(env, orgScope(ctx).tx, actorOf(ctx), params, body) },
    'studio.classes.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeCases(env, orgScope(ctx).tx, actorOf(ctx), params, body) },
    'studio.classes.measure': { authz: EDIT, rateLimit: MEASURES, audit: OWN_ROWS, handle: (ctx, { params, body }) => startMeasuring(env, orgScope(ctx).tx, actorOf(ctx), params, body) },
    'studio.classes.stop': { authz: EDIT, rateLimit: MEASURES, audit: OWN_ROWS, handle: (ctx, { params }) => stopMeasuring(env, orgScope(ctx).tx, actorOf(ctx), params, params.id) },
  }
}
