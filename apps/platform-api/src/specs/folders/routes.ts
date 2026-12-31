/**
 * DOC-7: the `specs.contents.*` routes (`packages/platform-client/src/schemas/specs-contents.ts`): the specification of a project in
 * folders. Everyone who reads the project's documents reads its contents, somebody with a role on a part of it only what is theirs.
 * Who edits its documents changes the folders and the order. While the kill switch `specs.folders` is off, all of it can be read
 * and nothing changes.
 */
import type { ContentsArranged, SPECS_CONTENTS_ROUTES, SpecContents } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { DIFFERENCES_FLAG } from '../../drift/differences/env.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { ownersOn } from '../../knowledge/owners/switch.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { deputiesNow } from '../deputies/store.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specJson, specsContext, WRITES } from '../http.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { shortRoom } from '../project-room.ts'
import { allSpecs } from '../reads.ts'
import { createSpec } from '../store.ts'
import { requireTemplateOn } from '../starter-templates.ts'
import { addFolder, arrangeProject, changeFolder, contentsDocuments, contentsTree, deleteFolder, FOLDERS_FLAG, headingsOf, moveContents, progressOf } from './service.ts'
import { searchTree, specTree, treeRows, type TreeReader } from './spec-tree.ts'
import type { TreeRows } from './spec-tree-store.ts'

type R = typeof SPECS_CONTENTS_ROUTES
/** A structure can make 50 specs at once, so it is limited like the 30 single ones an hour. */
const ARRANGES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 10, windowSeconds: 3600 }]

export function contentsHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  /** Their own transactions, one after the other: parsing the texts holds no connection. */
  const ofTree = { ...read, authz: { ...read.authz, transaction: 'authz-only' } } as const
  /** What the caller sees of the project, and what they may do with it. */
  const treeOf = async (ctx: RequestContext, orgId: string, projectId: string): Promise<{ reader: TreeReader; rows: TreeRows }> => {
    const { userId } = actorOf(ctx)
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        const project = await findLiveProject(tx, projectId)
        if (!project) throw new ApiError('not_found')
        const { role, allowed, areas } = await allowedSpecsActions(tx, { userId }, project)
        if (!role) throw new ApiError('not_found')
        const enabled = deps.flags.isEnabled(FOLDERS_FLAG, { orgId, userId })
        return {
          reader: {
            orgId,
            userId,
            enabled,
            mayEdit: enabled && !areas && allowed.includes('document.edit'),
            partial: areas === true,
            onePage: fullDepthOn(deps.flags, orgId, userId),
            flags: {
              userId,
              deputies: deputiesNow(deps, orgId),
              differences: deps.flags.isEnabled(DIFFERENCES_FLAG, { orgId }),
              points: deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }),
              questions: ownersOn(orgId),
            },
            depth: fullDepthOn(deps.flags, orgId, userId),
          },
          rows: await treeRows(tx, project.id),
        }
      },
      { userId, name: 'specs.contents.tree.read' },
    )
  }
  const write = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.contents.get': {
      ...read,
      async handle(ctx, { params }): Promise<SpecContents> {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const project = await findLiveProject(tx, params.projectId)
        if (!project) throw new ApiError('not_found')
        const { allowed, areas } = await allowedSpecsActions(tx, { userId }, project)
        const enabled = deps.flags.isEnabled(FOLDERS_FLAG, { orgId: params.orgId, userId })
        const progress = await progressOf(tx, params.projectId)
        const room = await shortRoom(tx, params.projectId, userId, 'features', null, deps.now())
        return {
          enabled,
          mayEdit: enabled && !areas && allowed.includes('document.edit'),
          partial: areas === true,
          tree: await contentsTree(tx, params.projectId, areas === true),
          specs: (await allSpecs(tx, params.projectId)).map((s) => ({ ...specJson(s), ...(progress.get(s.spec.id) ?? { workItems: { total: 0, done: 0 }, finished: false }) })) as SpecContents['specs'],
          documents: await contentsDocuments(tx, params.projectId),
          ...(room ? { room } : {}),
        }
      },
    },
    'specs.contents.headings': { ...read, handle: (ctx, { params, query }) => headingsOf(orgScope(ctx).tx, params.projectId, query.documents) },
    'specs.contents.tree': {
      ...ofTree,
      async handle(ctx, { params }) {
        const { reader, rows } = await treeOf(ctx, params.orgId, params.projectId)
        return specTree(deps, params.projectId, reader, rows)
      },
    },
    'specs.contents.search': {
      ...ofTree,
      async handle(ctx, { params, query }) {
        const { reader, rows } = await treeOf(ctx, params.orgId, params.projectId)
        return searchTree(deps, params.projectId, reader, rows, query.q)
      },
    },
    'specs.contents.addFolder': {
      ...write,
      async handle(ctx, { params, body }) {
        const { folderId, tree } = await addFolder(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        return { ...tree, folderId }
      },
    },
    'specs.contents.changeFolder': { ...write, handle: (ctx, { params, body }) => changeFolder(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.folderId, body) },
    'specs.contents.deleteFolder': { ...write, handle: (ctx, { params }) => deleteFolder(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.folderId) },
    'specs.contents.move': { ...write, handle: (ctx, { params, body }) => moveContents(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body) },
    'specs.contents.arrange': {
      ...write,
      rateLimit: ARRANGES,
      async handle(ctx, { params, body }): Promise<ContentsArranged> {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const sctx = specsContext(deps, ctx)
        for (const spec of body.folders.flatMap((f) => f.specs)) requireTemplateOn(deps.flags, params.orgId, actor.userId, spec.template)
        const { foldersMade, specsMade, tree } = await arrangeProject(tx, sctx, actor, params.projectId, body, async (spec) => (await createSpec(tx, sctx, actor, params.projectId, spec)).spec)
        return { ...tree, foldersMade, specsMade }
      },
    },
  }
}
