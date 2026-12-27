/**
 * DOC-7: the `specs.contents.*` routes (`packages/platform-client/src/schemas/specs-contents.ts`): the specification of a project in
 * folders. Everyone who reads the project's documents reads its contents, somebody with a role on a part of it only what is theirs.
 * Who edits its documents changes the folders and the order. While the kill switch `specs.folders` is off, all of it can be read
 * and nothing changes.
 */
import type { ContentsArranged, SPECS_CONTENTS_ROUTES, SpecContents } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specJson, specsContext, WRITES } from '../http.ts'
import { allSpecs } from '../reads.ts'
import { createSpec } from '../store.ts'
import { requireTemplateOn } from '../starter-templates.ts'
import { addFolder, arrangeProject, changeFolder, contentsDocuments, contentsTree, deleteFolder, FOLDERS_FLAG, headingsOf, moveContents, progressOf } from './service.ts'

type R = typeof SPECS_CONTENTS_ROUTES
/** A structure can make 50 specs at once, so it is limited like the 30 single ones an hour. */
const ARRANGES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 10, windowSeconds: 3600 }]

export function contentsHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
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
        return {
          enabled,
          mayEdit: enabled && !areas && allowed.includes('document.edit'),
          partial: areas === true,
          tree: await contentsTree(tx, params.projectId, areas === true),
          specs: (await allSpecs(tx, params.projectId)).map((s) => ({ ...specJson(s), ...(progress.get(s.spec.id) ?? { workItems: { total: 0, done: 0 }, finished: false }) })) as SpecContents['specs'],
          documents: await contentsDocuments(tx, params.projectId),
        }
      },
    },
    'specs.contents.headings': { ...read, handle: (ctx, { params, query }) => headingsOf(orgScope(ctx).tx, params.projectId, query.documents) },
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
