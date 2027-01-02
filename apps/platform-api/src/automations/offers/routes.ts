/**
 * SWI-1: the routes of what a project is offered (`packages/platform-client/src/schemas/specs-automation-offers.ts`), behind
 * `specs.full_depth`. Everybody on the project may ask (`automations.read`, 120 a minute), and who may not switch automations is
 * offered nothing; the presses are edits of the automations (`automations.manage`, 60 an hour). Without a role on the project, or in
 * another organisation, 404.
 */
import type { SPECS_AUTOMATION_OFFER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, specsContext, traceProject } from '../../specs/http.ts'
import { automationProjectResource } from '../authz.ts'
import { linesEnvOf } from '../overview-routes.ts'
import { AUTOMATION_EDITS, AUTOMATION_READS, AUTOMATIONS_OWN_AUDIT, personOf } from '../routes.ts'
import { answerOffer, closeOffer, notNowElsewhere, offerNow, offersFor, offersOn, tryOffer, type OffersEnv } from './service.ts'

export function offersEnvOf(deps: AppDeps): (ctx: RequestContext) => OffersEnv {
  const linesEnv = linesEnvOf(deps)
  return (ctx) => ({ ...linesEnv(ctx), catalogue: deps.recommendedAutomations, events: specsContext(deps, ctx) })
}

/** The offer of the comparison of code and documents, for the other places that ask the same (a repository, the page Designs). */
export interface CompareElsewhere {
  /** Whether this person is offered it now, and which offer it is; null: offers are as before (`specs.full_depth` is off). */
  now(ctx: RequestContext, projectId: string): Promise<{ isOffered: boolean; number: number } | null>
  /** **Not now** was pressed there: it holds for the offer on the home too. */
  notNow(ctx: RequestContext, projectId: string): Promise<void>
}

export function compareElsewhere(deps: AppDeps): CompareElsewhere {
  const envOf = offersEnvOf(deps)
  return {
    async now(ctx, projectId) {
      const { tx } = orgScope(ctx)
      const env = envOf(ctx)
      return offersOn(env, tx.orgId) ? offerNow(tx, env, personOf(ctx), projectId, 'compare') : null
    },
    async notNow(ctx, projectId) {
      const { tx } = orgScope(ctx)
      if (offersOn(envOf(ctx), tx.orgId)) await notNowElsewhere(tx, deps, personOf(ctx), projectId, 'compare')
    },
  }
}

export function automationOfferHandlers(deps: AppDeps): Handlers<typeof SPECS_AUTOMATION_OFFER_ROUTES> {
  const envOf = offersEnvOf(deps)
  const press = { authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource }, rateLimit: AUTOMATION_EDITS, audit: { none: AUTOMATIONS_OWN_AUDIT } } as const
  const now = (ctx: RequestContext, projectId: string) => offersFor(orgScope(ctx).tx, envOf(ctx), personOf(ctx), projectId)

  return {
    'specs.automations.offers': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return now(ctx, params.projectId)
      },
    },

    'specs.automations.answerOffer': {
      ...press,
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        await answerOffer(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.offer, body)
        return now(ctx, params.projectId)
      },
    },

    'specs.automations.tryOffer': {
      ...press,
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        await tryOffer(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.offer, body)
        return now(ctx, params.projectId)
      },
    },

    'specs.automations.closeOffer': {
      ...press,
      audit: { none: 'puts away the result of a try that somebody has read; the try itself is recorded as automations.run_requested, and what they say to the offer as specs.automation.offer_answered' },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await closeOffer(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.projectId, params.offer)
        return now(ctx, params.projectId)
      },
    },
  }
}
