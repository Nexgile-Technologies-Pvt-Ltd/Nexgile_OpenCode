/**
 * Specs of a project (SPC-01 step 4): list, create (with the desktop app's starter documents), read by id or slug,
 * change the title, delete (soft: restorable for 30 days), list the deleted ones, restore.
 *
 * A new spec's slug is `slugifySpecName(name)`; a name with letters or digits but none of them Latin ("登录") gets the
 * first free `spec`, `spec-2`…, and one with no letter or digit at all is 422 `invalid_name`. A slug the project uses
 * (or, for a name without Latin letters, the title of a live spec) answers 409 `conflict` with `details.suggestedSlug`. A deleted spec answers 404 everywhere but `restore`,
 * and only `listDeleted` lists it, for those who may restore it.
 * DOC-1: New spec also takes the feature documents the spec changes (`features`, features.ts).
 * RPL-2: and the template to start from (`template: 'data_migration'`), refused while `specs.data_migration` is off.
 * DOC-7: and the folder it goes into (`folderId`, folders/service.ts).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, SPEC_CREATES, specJson, specResource, specsContext, traceProject, WRITES } from './http.ts'
import { getSpecBySlug, listDeletedSpecs, listSpecs, specView } from './reads.ts'
import { setSpecFeatures } from './features.ts'
import { FOLDERS_FLAG, placeNew } from './folders/service.ts'
import { requireTemplateOn } from './starter-templates.ts'
import { specGone } from './one-page/moved-to.ts'
import { createSpec, deleteSpec, getSpecRow, purgeDateOf, restoreSpec, SPECS_RETENTION_DAYS, updateSpec } from './store.ts'

type R = typeof SPECS_ROUTES
type SpecRoutes = 'specs.specs.list' | 'specs.specs.create' | 'specs.specs.getBySlug' | 'specs.specs.get' | 'specs.specs.update' | 'specs.specs.delete' | 'specs.specs.restore' | 'specs.specs.listDeleted'

export function specHandlers(deps: AppDeps): Pick<Handlers<R>, SpecRoutes> {
  return {
    'specs.specs.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listSpecs(orgScope(ctx).tx, params.projectId, query)
        return { items: page.items.map(specJson), nextCursor: page.nextCursor }
      },
    },

    'specs.specs.create': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SPEC_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const sctx = specsContext(deps, ctx)
        const { features, folderId, ...input } = body
        requireTemplateOn(deps.flags, params.orgId, actorOf(ctx).userId, input.template)
        if (folderId && !deps.flags.isEnabled(FOLDERS_FLAG, { orgId: params.orgId, userId: actorOf(ctx).userId })) {
          throw new ApiError('feature_disabled', 'Folders of specs are turned off for now in this organisation.', { details: { flag: FOLDERS_FLAG } })
        }
        const { spec, documents } = await createSpec(tx, sctx, actorOf(ctx), params.projectId, input)
        // DOC-1: the features the new spec changes, in the same transaction (a feature that is not the project's undoes the spec)
        if (features && features.length > 0) await setSpecFeatures(tx, sctx, actorOf(ctx), spec.id, features)
        // DOC-7: the folder it goes into, last (a folder that is not the project's undoes the spec)
        if (folderId) await placeNew(tx, params.projectId, { kind: 'spec', id: spec.id }, folderId)
        return specJson({ spec, documents })
      },
    },

    'specs.specs.getBySlug': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await getSpecBySlug(tx, params.projectId, params.slug)
        if (!spec) throw await specGone(tx, params.projectId, params.slug)
        return specJson(await specView(tx, spec))
      },
    },

    'specs.specs.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await getSpecRow(tx, params.specId)
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        return specJson(await specView(tx, spec))
      },
    },

    'specs.specs.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const spec = await updateSpec(tx, specsContext(deps, ctx), actorOf(ctx), params.specId, body)
        traceProject(ctx, spec.projectId)
        return specJson(await specView(tx, spec))
      },
    },

    'specs.specs.delete': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { projectId } = await deleteSpec(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId)
        traceProject(ctx, projectId)
        return undefined
      },
    },

    'specs.specs.restore': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await restoreSpec(tx, specsContext(deps, ctx), actorOf(ctx), params.specId)
        traceProject(ctx, spec.projectId)
        return specJson(await specView(tx, spec))
      },
    },

    'specs.specs.listDeleted': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const since = new Date(deps.now() - SPECS_RETENTION_DAYS * 86_400_000)
        const page = await listDeletedSpecs(orgScope(ctx).tx, params.projectId, since, query)
        return {
          items: page.items.map((spec) => ({ id: spec.id, slug: spec.slug, title: spec.title, type: spec.type, deletedAt: spec.deletedAt.toISOString(), purgeAfter: purgeDateOf(spec.deletedAt).toISOString(), ...(spec.isSigned ? { staysStored: true as const } : {}) })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}
