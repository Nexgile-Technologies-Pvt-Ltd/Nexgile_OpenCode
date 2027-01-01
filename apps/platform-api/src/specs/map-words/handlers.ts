/** The routes of the company map in Specs (USE-5, docs/specs/terms.md#words-of-the-company-map). Behind `cloud.company_map`, which `flags/registry.ts` asks before any of them. */
import { asPlatform } from '@nexgile/db'
import type { SPECS_MAP_WORD_ROUTES, SpecMapWords, SpecTermOnMapBody } from '@nexgile/platform-client'
import { authorize, AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { opensMap } from '../../company-map/access.ts'
import { doerOf } from '../../company-map/routes.ts'
import { viewerOf } from '../../company-map/viewer.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { projectWritingStandard } from '../templates.ts'
import { termOnMap } from './on-map.ts'
import { standingIn, targetsFor } from './reads.ts'
import { guestsSeeTheMap } from './settings.ts'
import { wordsFor, wordsForGuest } from './words.ts'

export function mapWordHandlers(deps: AppDeps): Handlers<typeof SPECS_MAP_WORD_ROUTES> {
  /** The right of the company map, beside the one on the project. */
  const allowed = async (ctx: RequestContext, action: 'company_map.read' | 'company_map.write'): Promise<void> => {
    const decision = await authorize(ctx, action, { orgId: orgScope(ctx).orgId })
    if (!decision.allow) throw new AuthzRefusal(action, decision.reason, 'forbidden')
  }
  const onMap = async (ctx: RequestContext, projectId: string | null, termId: string, body: SpecTermOnMapBody) => {
    await allowed(ctx, body.do === 'propose' ? 'company_map.write' : 'company_map.read')
    const actor = actorOf(ctx)
    return termOnMap({ audit: deps.auditSink, now: deps.now, specs: specsContext(deps, ctx) }, orgScope(ctx).tx, { actor, doer: doerOf(ctx), viewer: { ...viewerOf(ctx), userId: actor.userId } }, projectId, termId, body)
  }
  return {
    'specs.mapWords.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params: { orgId, projectId } }): Promise<SpecMapWords> {
        const { tx, projectGuest, standing } = orgScope(ctx)
        const { language } = await projectWritingStandard(tx, projectId)
        if (projectGuest) {
          // the same empty list whether the project does not show them or none of them stands in its documents
          const names = (await guestsSeeTheMap(tx, projectId)) ? await standingIn(tx, projectId) : new Set<string>()
          const items = names.size === 0 ? [] : await asPlatform(() => deps.db.withOrg(orgId, (system) => wordsForGuest(system, deps.now(), names), { name: 'spec_map_words.for_guest' }))
          return { items, omitted: 0, language, opens: false }
        }
        await allowed(ctx, 'company_map.read')
        return { ...(await wordsFor(tx, viewerOf(ctx), deps.now())), language, opens: opensMap({ standing }) }
      },
    },

    'specs.mapWords.targets': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params: { orgId, projectId } }) {
        await allowed(ctx, 'company_map.read')
        return targetsFor(orgScope(ctx).tx, viewerOf(ctx), projectId, deps.now())
      },
    },

    'specs.terms.onMap': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const term = await onMap(ctx, params.projectId, params.termId, body)
        ctx.log.info('Term put beside the company map', { event: 'specs.term.on_map', does: body.do, project_id: params.projectId, term_id: term.id })
        return term
      },
    },

    'specs.orgTerms.onMap': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const term = await onMap(ctx, null, params.termId, body)
        ctx.log.info('Organisation term put beside the company map', { event: 'specs.org_term.on_map', does: body.do, term_id: term.id })
        return term
      },
    },
  }
}
