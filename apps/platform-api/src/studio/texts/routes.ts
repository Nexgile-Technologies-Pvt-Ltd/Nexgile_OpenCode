/**
 * The routes of the shared texts (#1771, `STUDIO_TEXT_ROUTES`; docs/agents/shared-texts.md). Every member reads them. Whoever may change packages
 * writes them and takes them into projects.
 *
 * With the library of skills a new version waits for a second person. An organisation that turned the library off again (RDY-1) has no page on
 * which somebody approves one, so nobody writes a version there until it is on again: otherwise it would be a way around the approval.
 */
import type { STUDIO_TEXT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { createText, deleteText, getText, getVersion, listTexts, takeText, type TextsEnv, textsOfProject, writeText } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioTextHandlers(deps: AppDeps): Handlers<typeof STUDIO_TEXT_ROUTES> {
  const env: TextsEnv = { ...studioEnv(deps), library: (who) => deps.flags.isEnabled('studio.gaps.lib', who) }
  const mayWrite = (ctx: RequestContext) => {
    const who = { orgId: orgScope(ctx).orgId, userId: actorOf(ctx).userId }
    if (env.library(who) || !deps.flags.holds('studio.gaps.lib', who)) return
    throw new ApiError('feature_disabled', 'A new version needs somebody to approve it in the library, and your organisation has turned the library off. An Owner or Admin turns it on under Settings, New parts of Studio.', { details: { flag: 'studio.gaps.lib' } })
  }
  return {
    'studio.texts.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listTexts(env, orgScope(ctx).tx, actorOf(ctx)) },
    'studio.texts.create': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { body }) => (mayWrite(ctx), createText(env, orgScope(ctx).tx, actorOf(ctx), body)) },
    'studio.texts.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getText(orgScope(ctx).tx, params.textId, memberAllows(ctx.org!.standing, 'studio.package.edit')) },
    'studio.texts.write': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, body }) => (mayWrite(ctx), writeText(env, orgScope(ctx).tx, actorOf(ctx), params.textId, body)) },
    'studio.texts.version': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getVersion(orgScope(ctx).tx, params.textId, params.version) },
    'studio.texts.delete': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteText(env, orgScope(ctx).tx, actorOf(ctx), params.textId)
        return undefined
      },
    },
    'studio.texts.ofProject': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => textsOfProject(orgScope(ctx).tx, params.projectId) },
    'studio.texts.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => {
      const { tx, orgId } = orgScope(ctx)
      const by = actorOf(ctx)
      if (body.always.length > 0 && !env.library({ orgId, userId: by.userId })) throw new ApiError('feature_disabled', 'Texts that an agent always reads are not open yet.', { details: { flag: 'studio.gaps.lib' } })
      return takeText(env, tx, by, params.projectId, body)
    } },
  }
}
