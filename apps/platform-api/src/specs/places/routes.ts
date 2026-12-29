/**
 * RPL-7: the `specs.places.*` routes (`packages/platform-client/src/schemas/specs-places.ts`). Everyone who reads the
 * project's documents reads where its features are live; the names of the places only with a role of their own on the
 * project. Who edits its documents changes both. While the kill switch `specs.places` is off, everything can be read
 * and exported and nothing changes.
 */
import type { OrgTx } from '@nexgile/db'
import type { Places, SPECS_PLACE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { placesCsv } from './csv.ts'
import { addPlaces, answerStep, changePlaces, deletePlace, featurePlaces, namesShown, PLACES_FLAG, placesOf, renamePlace, setStates, undoChange, type PlacesViewer } from './service.ts'

type R = typeof SPECS_PLACE_ROUTES
const EXPORTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

export function placeHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const
  const write = { authz: edit, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(tx: OrgTx, userId: string, projectId: string): Promise<PlacesViewer> {
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(PLACES_FLAG, { orgId: tx.orgId, userId })
    return { enabled, mayEdit: enabled && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit'), named: await namesShown(tx, userId, projectId) }
  }
  const answer = async (ctx: RequestContext, projectId: string): Promise<Places> => {
    const { tx } = orgScope(ctx)
    return placesOf(tx, projectId, await viewer(tx, actorOf(ctx).userId, projectId))
  }
  /** Makes the change and answers the places as they are then. */
  const change = async (ctx: RequestContext, projectId: string, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>): Promise<Places> => {
    await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))
    return answer(ctx, projectId)
  }

  return {
    'specs.places.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params.projectId) },
    'specs.places.add': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => addPlaces(tx, sctx, actor, params.projectId, body)) },
    'specs.places.change': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => changePlaces(tx, sctx, actor, params.projectId, body)) },
    'specs.places.rename': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => renamePlace(tx, sctx, actor, params.projectId, params.placeId, body.name)) },
    'specs.places.delete': { ...write, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => deletePlace(tx, sctx, actor, params.projectId, params.placeId)) },
    'specs.places.set': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => setStates(tx, sctx, actor, params.projectId, body)) },
    'specs.places.undo': {
      ...write,
      handle: async (ctx, { params }) => {
        const done = await undoChange(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.changeId)
        return { places: await answer(ctx, params.projectId), ...done }
      },
    },
    'specs.places.answerStep': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => answerStep(tx, sctx, actor, params.projectId, params.stepId, body.answer)) },
    'specs.places.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { ...read, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const names = query.names === 'true'
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const may = await viewer(tx, actor.userId, params.projectId)
            if (names && !may.named) throw new ApiError('forbidden', 'Only people with a role on the project see the names of its places.')
            const places = await placesOf(tx, params.projectId, may)
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId: params.projectId,
              verb: 'specs.places.exported',
              objectType: 'spec_project',
              objectId: params.projectId,
              ...eventActor(actor),
              data: { project_id: params.projectId, names, places: places.places.length, features: places.features.length },
              meta: actor.meta,
            })
            const [project] = await tx.named('specs.places.export_name')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${params.projectId}`
            return { csv: placesCsv(places, names, undefined, query.separator), key: project!.key }
          },
          { userId: actor.userId, name: 'specs.places.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${out.key} places`) }
      },
    },
    'specs.places.ofFeature': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        return featurePlaces(tx, params.documentId, { userId }, (projectId) => viewer(tx, userId, projectId))
      },
    },
  }
}
