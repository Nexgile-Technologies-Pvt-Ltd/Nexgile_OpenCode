/**
 * RUL-7: the `specs.rechecks.*` routes (`packages/platform-client/src/schemas/specs-rechecks.ts`). Everyone who reads
 * the project's documents reads what changed in the code; who edits them looks, has the agent read, stops it and takes
 * the new lines over. While the kill switch `specs.feature_rechecks` is off, the newest look can be read and nothing
 * changes (the route gates of the registry).
 */
import type { SPECS_RECHECK_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { FlagKey } from '../../flags/registry.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { confirmSource, requirementSourcesEnv } from '../requirement-sources.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { FEATURE_RECHECKS_FLAG } from './events.ts'
import { createRecheck, latestJson, linesToTake, recheckJson, settleFeature, startRecheck, stopRecheck, takeLines, type RecheckViewer } from './service.ts'
import type { RecheckRow } from './store.ts'

type R = typeof SPECS_RECHECK_ROUTES

export function recheckHandlers(deps: AppDeps): Handlers<R> {
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<RecheckViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    const isOn = (key: FlagKey) => deps.flags.isEnabled(key, { orgId: tx.orgId, userId })
    return { enabled: isOn(FEATURE_RECHECKS_FLAG), mayLook: allowed.includes('document.edit'), hasAgent: isOn('specs.agent_drafting') }
  }
  type Change = (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<RecheckRow>
  const change = async (ctx: RequestContext, projectId: string, make: Change) => {
    const { tx } = orgScope(ctx)
    return recheckJson(tx, await make(tx, specsContext(deps, ctx), actorOf(ctx)), await viewer(ctx, projectId))
  }

  return {
    'specs.rechecks.latest': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => latestJson(orgScope(ctx).tx, params.projectId, await viewer(ctx, params.projectId)),
    },
    'specs.rechecks.create': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => createRecheck(tx, sctx, actor, params.projectId)) },
    'specs.rechecks.start': {
      ...edit,
      handle: (ctx, { params }) =>
        change(ctx, params.projectId, (tx, sctx, actor) => startRecheck(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, params.recheckId)),
    },
    'specs.rechecks.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopRecheck(tx, sctx, actor, params.projectId, params.recheckId)) },
    'specs.rechecks.settle': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => settleFeature(tx, sctx, actor, params.projectId, params.recheckId, params.documentId)) },
    'specs.rechecks.takeLines': {
      ...edit,
      // each piece of evidence is taken over in a transaction of its own (`confirmSource`)
      authz: { ...edit.authz, transaction: 'authz-only' },
      audit: { none: 'each source that is taken over writes its own audit row (specs.source.confirmed)' },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const env = requirementSourcesEnv(deps)
        const sources = await deps.db.withOrg(params.orgId, (tx) => linesToTake(tx, params.projectId, params.recheckId, params.documentId), { userId: actor.userId, name: 'specs.feature_rechecks.lines' })
        return takeLines(sources, ({ sourceId, changedAt }) => confirmSource(env, ctx.principal, actor, params.orgId, params.documentId, sourceId, { changedAt }))
      },
    },
  }
}
