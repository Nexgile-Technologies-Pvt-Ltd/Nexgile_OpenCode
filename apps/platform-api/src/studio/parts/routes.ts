/**
 * The routes of the new parts of Studio in an organisation (RDY-1, `STUDIO_PART_ROUTES`; docs/agents/new-parts.md#new-parts-of-an-organisation).
 * Every member sees them; its Owners and Admins turn them and ask for more. They stand behind no switch but `studio.enabled`: they are the switch.
 */
import type { ROUTES, STUDIO_PART_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { isHostedOffered } from '../hosted/real/service.ts'
import { actorOf } from '../projects/routes.ts'
import { askForPart, listParts, type PartsEnv, turnPart } from './service.ts'
import { stopsOf } from './stops.ts'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const DECIDE = { action: 'org.update', orgFrom: 'params.orgId' } as const
const READS = { key: 'user', limit: 240, windowSeconds: 60 } as const
const CHANGES = { key: 'user', limit: 60, windowSeconds: 60 } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioPartHandlers(deps: AppDeps): Handlers<typeof STUDIO_PART_ROUTES> {
  const env: PartsEnv = { audit: deps.auditSink, flags: deps.flags, now: deps.now, hasPlace: async (tx) => Boolean(deps.config.trials) || (await isHostedOffered(deps.config.hosted, tx)) }
  return {
    'studio.parts.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listParts(env, orgScope(ctx).tx) },
    'studio.parts.stops': { authz: DECIDE, rateLimit: READS, audit: null, handle: (ctx, { params }) => stopsOf(orgScope(ctx).tx, params.part) },
    'studio.parts.turn': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => turnPart(env, orgScope(ctx).tx, actorOf(ctx), params.part, body),
      // The page asks for what the part brings as soon as it has the answer: this instance knows of the change then, and the others hear of it meanwhile
      async aroundTransaction(_ctx, _input, transaction) {
        const answer = await transaction()
        await deps.flags.reread()
        return answer
      },
    } satisfies HandlerDef<(typeof ROUTES)['studio.parts.turn']>,
    'studio.parts.ask': { authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => askForPart(env, orgScope(ctx).tx, actorOf(ctx), params.part, body) },
  }
}
