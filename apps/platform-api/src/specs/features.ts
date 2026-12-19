/**
 * Living feature documents (DOC-1.1, decision SD-1). A feature document is a project document of kind `feature`
 * (created, renamed and deleted through the project documents routes, project-docs.ts); it says what one feature of
 * the product does today. Specs are the changes: a spec names the features it changes (`spec_feature_links`, migration
 * 0110), in New spec (`specs.specs.create`'s `features`) or later (PUT `/specs/:specId/features`), and a feature lists
 * the specs that change it with where each stands (GET `/documents/:documentId/changes`).
 *
 * - The features of a spec are live feature documents of the spec's project (404 otherwise), at most
 *   `MAX_FEATURES_PER_SPEC` (422 `limit_reached`, `features_per_spec`). PUT replaces them all under the spec's row lock,
 *   so two changes at once leave one of the two sets, never a mix.
 * - A link goes with its spec and its feature (foreign keys, on purge); while either is deleted it is not listed.
 * - A spec is finished when every phase is approved and every one of its work items is Done or Canceled, one Done at
 *   least (`specFinished`). DOC-1.2 acts on the finish; here it is only shown.
 * - Every change is recorded with `recordSpecsEvent` (`specs.spec.features_changed`: counts, never a name or title).
 */
import type { OrgTx, SpecRow } from '@nexgile/db'
import type { FeatureChange, SPECS_FEATURE_ROUTES, SpecFeature } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_SPEC, specFinished, type FinishItemStatus } from '@nexgile/spec-model/features'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, specResource, specsContext, traceProject, WRITES } from './http.ts'
import { getSpecRow, limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'

const featureNotFound = () => new ApiError('not_found', 'A feature document was not found in this project.')
const notFeature = () => new ApiError('conflict', 'Only a feature document has changes.', { details: { reason: 'not_feature' } })

interface SpecFeatureRow {
  id: string
  name: string
  title: string
  linkedAt: Date
  linkedBy: string | null
}

const featureJson = (r: SpecFeatureRow): SpecFeature => ({ id: r.id, name: r.name, title: r.title, linkedAt: r.linkedAt.toISOString(), linkedBy: r.linkedBy })

/** The live feature documents a spec changes, by title. */
export async function specFeatures(tx: OrgTx, specId: string): Promise<SpecFeature[]> {
  const rows = await tx.named('specs.features.of_spec')<SpecFeatureRow>`
    select d.id, d.name, d.title, l.created_at as "linkedAt", l.created_by as "linkedBy"
    from spec_feature_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and d.kind = 'feature'
    where l.org_id = ${tx.orgId} and l.spec_id = ${specId}
    order by lower(d.title), d.name, d.id
    limit ${MAX_FEATURES_PER_SPEC}`
  return rows.map(featureJson)
}

/**
 * Replace the features a spec changes with `documentIds` (the same id twice counts once). The spec's row is locked
 * first. 404 for a spec that is gone or a document that is not a live feature of its project; 422 `limit_reached`
 * over `MAX_FEATURES_PER_SPEC`. Records `specs.spec.features_changed` when the set changed.
 */
export async function setSpecFeatures(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, documentIds: readonly string[]): Promise<{ spec: SpecRow; features: SpecFeature[] }> {
  const ids = [...new Set(documentIds.map((id) => id.toLowerCase()))]
  if (ids.length > MAX_FEATURES_PER_SPEC) throw limitReached(ctx, 'features_per_spec', MAX_FEATURES_PER_SPEC)
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  if (ids.length > 0) {
    const found = await tx.named('specs.features.check')<{ id: string }>`
      select id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${spec.projectId} and spec_id is null and kind = 'feature' and deleted_at is null
        and id = any(${`{${ids.join(',')}}`}::uuid[])`
    if (found.length !== ids.length) throw featureNotFound()
  }
  const removed = await tx.named('specs.features.unlink')<{ documentId: string }>`
    delete from spec_feature_links
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and not (document_id = any(${`{${ids.join(',')}}`}::uuid[]))
    returning document_id as "documentId"`
  const at = new Date(ctx.now())
  const added = ids.length === 0
    ? []
    : await tx.named('specs.features.link')<{ documentId: string }>`
      insert into spec_feature_links (org_id, project_id, spec_id, document_id, created_by, created_at)
      select ${tx.orgId}, ${spec.projectId}, ${spec.id}, unnest(${`{${ids.join(',')}}`}::uuid[]), ${actor.userId}, ${at}
      on conflict do nothing
      returning document_id as "documentId"`
  if (added.length > 0 || removed.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId: spec.projectId,
      verb: 'specs.spec.features_changed',
      objectType: 'spec',
      objectId: spec.id,
      specId: spec.id,
      ...eventActor(actor),
      data: { project_id: spec.projectId, added: added.length, removed: removed.length, features: ids.length },
      meta: actor.meta,
    })
    await touchProject(tx, spec.projectId, at)
  }
  return { spec, features: await specFeatures(tx, spec.id) }
}

interface ChangeRow {
  specId: string
  slug: string
  title: string
  type: 'feature' | 'bugfix'
  workflow: FeatureChange['workflow']
  total: number
  done: number
  canceled: number
  statuses: FinishItemStatus[]
  linkedAt: Date
  linkedBy: string | null
}

/** Most specs the changes list reads (`FEATURE_CHANGES_MAX`). */
const CHANGES_MAX = 1000

/**
 * The specs that change a feature document, newest link first, with where each stands. 404 for a document that is
 * gone; 409 `conflict` (`not_feature`) for one that is not a feature.
 */
export async function featureChanges(tx: OrgTx, documentId: string): Promise<{ projectId: string; items: FeatureChange[] }> {
  const [doc] = await tx.named('specs.features.document')<{ projectId: string; kind: string; specId: string | null }>`
    select project_id as "projectId", kind, spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'feature' || doc.specId !== null) throw notFeature()
  const rows = await tx.named('specs.features.changes')<ChangeRow>`
    select s.id as "specId", s.slug, s.title, s.type, s.workflow, l.created_at as "linkedAt", l.created_by as "linkedBy",
           coalesce(w.total, 0)::int as total, coalesce(w.done, 0)::int as done, coalesce(w.canceled, 0)::int as canceled,
           coalesce(w.statuses, '{}') as statuses
    from spec_feature_links l
    join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
    left join lateral (
      select count(*) as total, count(*) filter (where i.status = 'done') as done, count(*) filter (where i.status = 'canceled') as canceled,
             array_agg(distinct i.status) as statuses
      from work_items i where i.org_id = s.org_id and i.spec_id = s.id
    ) w on true
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId}
    order by l.created_at desc, s.id desc
    limit ${CHANGES_MAX}`
  return {
    projectId: doc.projectId,
    items: rows.map((r) => ({
      specId: r.specId,
      slug: r.slug,
      title: r.title,
      type: r.type,
      workflow: r.workflow,
      workItems: { total: r.total, done: r.done, canceled: r.canceled },
      state: specFinished(r.workflow, r.statuses.map((status) => ({ status }))) ? 'finished' : 'open',
      linkedAt: r.linkedAt.toISOString(),
      linkedBy: r.linkedBy,
    })),
  }
}

// ---- handlers ----

type R = typeof SPECS_FEATURE_ROUTES

export function featureHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.features.ofSpec': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await getSpecRow(tx, params.specId)
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        return { items: await specFeatures(tx, spec.id) }
      },
    },

    'specs.features.setForSpec': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { spec, features } = await setSpecFeatures(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, body.documentIds)
        traceProject(ctx, spec.projectId)
        return { items: features }
      },
    },

    'specs.features.changes': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, items } = await featureChanges(orgScope(ctx).tx, params.documentId)
        traceProject(ctx, projectId)
        return { items }
      },
    },
  }
}
