/**
 * SOU-3: the `specs.valueChanges.*` routes (`packages/platform-client/src/schemas/specs-value-changes.ts`). Everyone who reads the project's
 * pages reads what changed in them; who may suggest a change decides about the places. While the kill switch `specs.full_depth` is off,
 * nothing is found and none of them answers (the route gates of the registry), but what was written can go back.
 *
 * Which lines of code a person may open is asked at the Git host where that counts (BRN-4), so each makes its own transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_VALUE_CHANGE_ROUTES, ValueChange } from '@nexgile/platform-client'
import { WithStatus, type Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { changeJson, changeOf, changesOfProject, goBack, makeItem, meanOther, putIn, withCode, type ReadChange, type ValueChangesViewer } from './service.ts'
import type { ChangeRow } from './store.ts'

export function valueChangesHandlers(deps: AppDeps): Handlers<typeof SPECS_VALUE_CHANGE_ROUTES> {
  const authz = (action: 'specs.document.read' | 'specs.document.suggest' | 'specs.document.comment' | 'specs.workItem.write') => ({ action, orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }) as const
  const read = { authz: authz('specs.document.read'), rateLimit: READS, audit: null } as const
  const write = { rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const decide = { authz: authz('specs.document.suggest'), ...write } as const
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })

  type Params = { orgId: string; projectId: string }
  type Viewed = SpecsChangeActor & { userId: string }
  const viewerOf = (ctx: RequestContext, { orgId }: Params): { actor: Viewed; viewer: ValueChangesViewer } => {
    const actor = actorOf(ctx) as Viewed
    const who = { orgId, userId: actor.userId }
    return { actor, viewer: { userId: actor.userId, isOn: deps.flags.isEnabled(FULL_DEPTH_FLAG, who), testsOn: deps.flags.isEnabled('specs.tests', who) } }
  }
  const within = <T>(ctx: RequestContext, params: Params, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => {
    traceProject(ctx, params.projectId)
    return deps.db.withOrg(params.orgId, fn, { userId: viewerOf(ctx, params).actor.userId, name: `specs.value_changes.${name}` })
  }
  const answer = async (ctx: RequestContext, params: Params, found: ReadChange): Promise<ValueChange> => {
    const hasCode = [...found.repositories.keys()].length > 0
    return withCode(found, hasCode ? ((await scopeOf({ ...params, userId: viewerOf(ctx, params).actor.userId }))?.readable ?? null) : null)
  }
  type Decide = (tx: OrgTx, sctx: SpecsContext, actor: Viewed, viewer: ValueChangesViewer) => Promise<ChangeRow>
  const decided = async (ctx: RequestContext, params: Params, name: string, fn: Decide): Promise<ValueChange> => {
    const { actor, viewer } = viewerOf(ctx, params)
    return answer(ctx, params, await within(ctx, params, name, async (tx) => changeJson(tx, await fn(tx, specsContext(deps, ctx), actor, viewer), viewer)))
  }

  return {
    'specs.valueChanges.list': { ...read, handle: (ctx, { params, query }) => within(ctx, params, 'list', (tx) => changesOfProject(tx, params.projectId, query.documentId ?? null, viewerOf(ctx, params).viewer)) },
    'specs.valueChanges.get': { ...read, handle: async (ctx, { params }) => answer(ctx, params, await within(ctx, params, 'get', async (tx) => changeJson(tx, await changeOf(tx, params.projectId, params.changeId), viewerOf(ctx, params).viewer))) },
    'specs.valueChanges.change': { ...decide, handle: (ctx, { params, body }) => decided(ctx, params, 'change', (tx, sctx, actor, viewer) => putIn(tx, sctx, actor, viewer, params.projectId, params.changeId, body.placeIds, 'change')) },
    'specs.valueChanges.flag': { ...write, authz: authz('specs.document.comment'), handle: (ctx, { params, body }) => decided(ctx, params, 'flag', (tx, sctx, actor, viewer) => putIn(tx, sctx, actor, viewer, params.projectId, params.changeId, body.placeIds, 'flag')) },
    'specs.valueChanges.other': { ...decide, handle: (ctx, { params, body }) => decided(ctx, params, 'other', (tx, sctx, actor, viewer) => meanOther(tx, sctx, actor, viewer, params.projectId, params.changeId, body.placeIds)) },
    'specs.valueChanges.back': { ...decide, handle: (ctx, { params }) => decided(ctx, params, 'back', (tx, sctx, actor, viewer) => goBack(tx, sctx, actor, viewer, params.projectId, params.changeId)) },
    'specs.valueChanges.item': {
      ...write,
      authz: authz('specs.workItem.write'),
      async handle(ctx, { params }) {
        const { actor } = viewerOf(ctx, params)
        const readable = (await scopeOf({ ...params, userId: actor.userId }))?.readable ?? null
        return new WithStatus(201, await decided(ctx, params, 'item', (tx, sctx, who, viewer) => makeItem(tx, sctx, workItemsContext(deps, ctx), who, viewer, params.projectId, params.changeId, readable)))
      },
    },
  }
}
