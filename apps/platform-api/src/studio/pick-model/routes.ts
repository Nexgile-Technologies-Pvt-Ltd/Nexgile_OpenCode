/**
 * The routes of the model that Studio proposes for an agent (BLD-2, `STUDIO_MODEL_CHOICE_ROUTES`; docs/agents/models.md#studio-proposes-one), behind the switch `studio.gaps.mdl`. Every
 * member who sees the project reads the proposal. Who may change the package asks a model, tries some, and takes one into the draft.
 */
import type { STUDIO_MODEL_CHOICE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { askLevel, type ModelChoiceEnv, modelHints, modelPage, stopTrying, takeModel, tryModels } from './service.ts'

/** The page looks every two seconds while something runs, in more than one window. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one asks models. */
const STARTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioModelChoiceHandlers(deps: AppDeps): Handlers<typeof STUDIO_MODEL_CHOICE_ROUTES> {
  const env: ModelChoiceEnv = {
    ...studioEnv(deps), encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.modelChoice.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => modelPage(env, orgScope(ctx).tx, params.projectId, params.agent, query) },
    'studio.modelChoice.ask': { authz: EDIT, rateLimit: STARTS, audit: OWN_ROWS, handle: (ctx, { params, body }) => askLevel(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.agent, body) },
    'studio.modelChoice.try': { authz: EDIT, rateLimit: STARTS, audit: OWN_ROWS, handle: (ctx, { params, body }) => tryModels(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.agent, body) },
    'studio.modelChoice.stop': {
      authz: EDIT, rateLimit: CHANGES, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      async handle(ctx, { params }) {
        await stopTrying(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.agent, params.setId)
        return undefined
      },
    },
    'studio.modelChoice.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeModel(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.agent, body) },
    'studio.modelChoice.hints': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => modelHints(env, orgScope(ctx).tx, params.projectId) },
  }
}
