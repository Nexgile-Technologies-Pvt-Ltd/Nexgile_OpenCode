/**
 * Dictation without a workspace, and the models that run in the browser (EVR-3, docs/cloud/dictation.md):
 *
 * POST   /api/v1/orgs/:orgId/dictation                      ai.dictation.transcribe   workspace.create   90 a minute per person
 * GET    /api/v1/orgs/:orgId/dictation/models/:model        ai.dictation.model        org.read          120 a minute per person
 * GET    /api/v1/orgs/:orgId/dictation/models/:model/file   ai.dictation.modelFile    org.read          240 a minute per person
 *
 * Who may only read (`workspace.create` is refused) spends no money of the organisation, and has the browser. Nothing that is said is logged or audited.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RequestContext } from '../../http/context.ts'
import { ModelFiles } from './model-files.ts'
import { transcribePiece } from './piece.ts'

type Routes = typeof ROUTES

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export interface DictationHandlerOptions {
  models?: ModelFiles
  /** Asks the speech services (tests pass their own). */
  fetch?: typeof fetch
}

export function dictationHandlers(deps: AppDeps, options: DictationHandlerOptions = {}): {
  'ai.dictation.transcribe': HandlerDef<Routes['ai.dictation.transcribe']>
  'ai.dictation.model': HandlerDef<Routes['ai.dictation.model']>
  'ai.dictation.modelFile': HandlerDef<Routes['ai.dictation.modelFile']>
} {
  const models = options.models ?? new ModelFiles({ store: deps.objectStore, logger: deps.logger, dir: deps.config.dictationModelDir })
  return {
    'ai.dictation.transcribe': {
      // The provider is asked after the rights were read, not while a transaction waits for it
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      // People pause about every four seconds
      rateLimit: { key: 'user', limit: 90, windowSeconds: 60 },
      audit: { none: 'What somebody says is never audited. What it costs is counted in the use of AI.' },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        return transcribePiece(deps, { orgId: params.orgId, userId: ctx.principal.userId }, body, ctx.signal, options.fetch)
      },
    },
    'ai.dictation.model': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params, query }) {
        noStore(ctx)
        return models.state(params.model, query.device)
      },
    },
    'ai.dictation.modelFile': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 240, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params, query }) {
        noStore(ctx)
        const body = await models.part(params.model, query.device, query.sha256, query.part)
        if (!body) throw new ApiError('not_found')
        return { body, contentType: 'application/octet-stream' }
      },
    },
  }
}
