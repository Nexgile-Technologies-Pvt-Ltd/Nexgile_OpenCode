/**
 * RPO-16: the `specs.comparisons.*` routes (`packages/platform-client/src/schemas/specs-comparisons.ts`). They belong to
 * no single project, so the handlers ask for the person's role on each project they touch (access.ts). While the kill
 * switch `specs.compare_systems` is off, what there is can be read and nothing changes (the route gates of the registry).
 */
import type { SPECS_COMPARISON_ROUTES } from '@nexgile/platform-client'
import { fileTitle } from '@nexgile/spec-model/spec-names'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { translator } from '../doc-files/words.ts'
import { actorOf, OWN_AUDIT, READS, specsContext, WRITES } from '../http.ts'
import { COMPARE_SYSTEMS_FLAG } from './access.ts'
import { registerCompareFeaturesKind, startComparison } from './compare.ts'
import { comparisonMarkdown } from './markdown.ts'
import { answerPair, candidatesOf, comparisonJson, listComparisons, look, openComparison, removeComparison, removeFeature, said } from './service.ts'

type R = typeof SPECS_COMPARISON_ROUTES

export function comparisonHandlers(deps: AppDeps): Handlers<R> {
  registerCompareFeaturesKind()
  let own: AgentJobsEnv | undefined
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  const jobs = () => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  const isOn = (ctx: RequestContext) => deps.flags.isEnabled(COMPARE_SYSTEMS_FLAG, { orgId: orgScope(ctx).orgId, userId: actorOf(ctx).userId })
  const hasAgent = (orgId: string, userId: string) => deps.flags.isEnabled('specs.agent_drafting', { orgId, userId })
  const read = { authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
  const write = { ...read, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.comparisons.candidates': { ...read, handle: (ctx, { query }) => candidatesOf(orgScope(ctx).tx, actorOf(ctx).userId, query.projects, isOn(ctx)) },
    'specs.comparisons.look': {
      ...write,
      audit: { none: 'a look reads what the person may read, and says nothing about any feature' },
      async handle(ctx, { body }) {
        ctx.log.info('Look for features that are the same', { event: 'specs.comparisons.look', projects: body.projects.length })
        return look(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx).userId, body.projects)
      },
    },
    'specs.comparisons.answer': { ...write, handle: (ctx, { body }) => answerPair(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), body) },
    'specs.comparisons.list': { ...read, handle: (ctx) => listComparisons(orgScope(ctx).tx, actorOf(ctx).userId, isOn(ctx)) },
    'specs.comparisons.get': {
      ...read,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return comparisonJson(tx, deps, actorOf(ctx).userId, await openComparison(tx, actorOf(ctx).userId, params.comparisonId), isOn(ctx), hasAgent(tx.orgId, actorOf(ctx).userId))
      },
    },
    'specs.comparisons.delete': {
      ...write,
      async handle(ctx, { params }) {
        await removeComparison(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.comparisonId)
        return undefined
      },
    },
    'specs.comparisons.removeFeature': {
      ...write,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return comparisonJson(tx, deps, actorOf(ctx).userId, await removeFeature(tx, specsContext(deps, ctx), actorOf(ctx), params.comparisonId, params.documentId), true, hasAgent(tx.orgId, actorOf(ctx).userId))
      },
    },
    'specs.comparisons.compare': {
      ...write,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return comparisonJson(tx, deps, actorOf(ctx).userId, await startComparison(tx, specsContext(deps, ctx), jobs(), actorOf(ctx), params.comparisonId), true, true)
      },
    },
    'specs.comparisons.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      ...read,
      authz: { ...read.authz, transaction: 'authz-only' },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const enabled = deps.flags.isEnabled(COMPARE_SYSTEMS_FLAG, { orgId: params.orgId, userId: actor.userId })
        const comparison = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const json = await comparisonJson(tx, deps, actor.userId, await openComparison(tx, actor.userId, params.comparisonId), enabled, hasAgent(params.orgId, actor.userId))
            await said(tx, specsContext(deps, ctx), actor, json.id, 'exported', { rows: json.rows.length })
            return json
          },
          { userId: actor.userId, name: 'specs.comparisons.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        const name = fileTitle(comparison.systems[0]?.features[0]?.title ?? '')
        return { body: comparisonMarkdown(comparison, translator()), contentType: 'text/markdown; charset=utf-8', fileName: `${name ? `${name}-` : ''}comparison.md` }
      },
    },
  }
}
