/**
 * The routes of deputies (SGN-8, `SPECS_DEPUTY_ROUTES`). Every member of the organisation reaches them: `service.ts`
 * decides whose deputy they may see, set, change and end, and answers 404 for one that is none of their business. Each
 * change writes its own audit row there.
 */
import type { SPECS_DEPUTY_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, READS, WRITES } from '../http.ts'
import { changeDeputy, endDeputy, listDeputies, setDeputy, type DeputiesContext } from './service.ts'

export function deputyHandlers(deps: AppDeps): Handlers<typeof SPECS_DEPUTY_ROUTES> {
  const context = (): DeputiesContext => ({ audit: deps.auditSink, notifier: createSpecsNotifier(deps.notifier), now: deps.now })
  const change = { authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.deputies.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        return { items: await listDeputies(tx, { userId: actorOf(ctx).userId, who: standing }, query.projectId?.toLowerCase() ?? null, deps.now()) }
      },
    },

    'specs.deputies.set': {
      ...change,
      handle(ctx, { body }) {
        const { tx, standing } = orgScope(ctx)
        return setDeputy(tx, context(), actorOf(ctx), standing, body)
      },
    },

    'specs.deputies.change': {
      ...change,
      handle(ctx, { params, body }) {
        const { tx, standing } = orgScope(ctx)
        return changeDeputy(tx, context(), actorOf(ctx), standing, params.deputyId.toLowerCase(), body)
      },
    },

    'specs.deputies.end': {
      ...change,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        await endDeputy(tx, context(), actorOf(ctx), standing, params.deputyId.toLowerCase())
        return undefined
      },
    },
  }
}
