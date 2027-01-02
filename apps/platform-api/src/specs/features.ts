/**
 * Living feature documents (DOC-1.1, decision SD-1). A feature document is a project document of kind `feature`
 * (created, renamed and deleted through the project documents routes, project-docs.ts); it says what one feature of
 * the product does today. Specs are the changes: a spec names the features it changes (`spec_feature_links`, migration
 * 0110), in New spec (`specs.specs.create`'s `features`) or later (PUT `/specs/:specId/features`), and a feature lists
 * the specs that change it with where each stands (GET `/documents/:documentId/changes`).
 *
 * - The features of a spec are live feature documents of the spec's project (404 otherwise; one that is retired only
 *   while the spec names it already), at most
 *   `MAX_FEATURES_PER_SPEC` (422 `limit_reached`, `features_per_spec`). PUT replaces them all under the spec's row lock,
 *   so two changes at once leave one of the two sets, never a mix.
 * - A link goes with its spec and its feature (foreign keys, on purge); while either is deleted it is not listed.
 * - A spec is finished when every phase is approved and every one of its work items is Done or Canceled, one Done at
 *   least (`specFinished`). DOC-1.2 acts on the finish (feature-updates.ts); the changes list shows when the spec was
 *   finished and what its latest finish did to the feature (`update`, from the link and its agent job).
 * - Every change is recorded with `recordSpecsEvent` (`specs.spec.features_changed`: counts, never a name or title).
 */
import type { OrgTx, SpecRow } from '@nexgile/db'
import type { FeatureChange, FeatureUpdate, SPECS_FEATURE_ROUTES, SpecFeature } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_SPEC, specFinished, type FinishItemStatus } from '@nexgile/spec-model/features'
import { memberIdOf, orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireUnchanged } from '../http/unchanged.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from './http.ts'
import { featureConnected } from './feature-connected.ts'
import { featureTree, moveFeature } from './feature-tree.ts'
import { fullDepthOn } from './full-depth.ts'
import { shortRoom } from './project-room.ts'
import { forgetRuleChanges } from './feature-rules.ts'
import { retiredFeatures } from './retirement/store.ts'
import { getSpecRow, limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { ofToday } from './past-work/today.ts'
import { nameOrder } from '../text-search/name-order.ts'

const featureNotFound = () => new ApiError('not_found', 'A feature document was not found in this project.')
const featureRetired = (title: string) => new ApiError('conflict', `The feature "${title}" is retired, so no spec can change it. Bring it back first.`, { details: { reason: 'feature_retired' } })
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
    order by ${nameOrder(tx, tx.fragment`d.title`)}, d.name, d.id
    limit ${MAX_FEATURES_PER_SPEC}`
  return rows.map(featureJson)
}

/**
 * Replace the features a spec changes with `documentIds` (the same id twice counts once). The spec's row is locked
 * first. 404 for a spec that is gone or a document that is not a feature of its project; 409 for a retired feature it did
 * not have; 422 `limit_reached` over `MAX_FEATURES_PER_SPEC`. Records `specs.spec.features_changed` when the set changed.
 */
export async function setSpecFeatures(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, documentIds: readonly string[], expected?: readonly string[]): Promise<{ spec: SpecRow; features: SpecFeature[] }> {
  const ids = [...new Set(documentIds.map((id) => id.toLowerCase()))]
  if (ids.length > MAX_FEATURES_PER_SPEC) throw limitReached(ctx, 'features_per_spec', MAX_FEATURES_PER_SPEC)
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  if (expected) requireUnchanged(expected.map((id) => id.toLowerCase()), (await specFeatures(tx, spec.id)).map((f) => f.id))
  if (ids.length > 0) {
    const found = await tx.named('specs.features.check')<{ id: string }>`
      select id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${spec.projectId} and spec_id is null and kind = 'feature' and deleted_at is null
        and (retired_at is null or exists (select 1 from spec_feature_links l where l.org_id = ${tx.orgId} and l.spec_id = ${spec.id} and l.document_id = spec_documents.id))
        and id = any(${`{${ids.join(',')}}`}::uuid[])`
    if (found.length !== ids.length) {
      const left = ids.filter((id) => !found.some((f) => f.id === id))
      const [retired] = await tx.named('specs.features.retired_of')<{ title: string }>`
        select title from spec_documents
        where org_id = ${tx.orgId} and project_id = ${spec.projectId} and spec_id is null and kind = 'feature' and deleted_at is null
          and retired_at is not null and id = any(${`{${left.join(',')}}`}::uuid[])
        order by ${nameOrder(tx, tx.fragment`title`)}, id
        limit 1`
      throw retired ? featureRetired(retired.title) : featureNotFound()
    }
  }
  const removed = await tx.named('specs.features.unlink')<{ documentId: string }>`
    delete from spec_feature_links
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and not (document_id = any(${`{${ids.join(',')}}`}::uuid[]))
    returning document_id as "documentId"`
  // IMP-3: what its criteria do to the rules of a feature it no longer changes
  await forgetRuleChanges(tx, spec.id, removed.map((r) => r.documentId))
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
    // SGN-7: who sees the spec because of a part of the project may be somebody else now
    await notifyRightsChanged(tx, spec.projectId)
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
  finishedAt: Date | null
  linkedAt: Date
  linkedBy: string | null
  updateState: 'queued' | 'started' | 'not_updated' | null
  updateReason: string | null
  updateJobId: string | null
  updateAt: Date | null
  jobStatus: string | null
  jobError: string | null
  jobSuggestions: number | null
  jobFinishedAt: Date | null
  requirementsWaiting: number
}

/** What the spec's latest finish did to the feature: the link's record, and its agent job's status once there is one. */
export function updateOf(r: Pick<ChangeRow, 'updateState' | 'updateReason' | 'updateJobId' | 'updateAt' | 'jobStatus' | 'jobError' | 'jobSuggestions' | 'jobFinishedAt'>): FeatureUpdate {
  const at = (d: Date | null) => (d ? d.toISOString() : null)
  switch (r.updateState) {
    case null:
      return { state: 'none', reason: null, jobId: null, suggestionCount: null, at: null }
    case 'queued':
      return { state: 'queued', reason: null, jobId: null, suggestionCount: null, at: at(r.updateAt) }
    case 'not_updated':
      return { state: 'not_updated', reason: r.updateReason, jobId: null, suggestionCount: null, at: at(r.updateAt) }
  }
  // started: the job row says the rest (gone after a year: the feature was updated then)
  if (!r.jobStatus) return { state: 'updated', reason: null, jobId: null, suggestionCount: null, at: at(r.updateAt) }
  if (r.jobStatus === 'succeeded') return { state: 'updated', reason: null, jobId: r.updateJobId, suggestionCount: r.jobSuggestions, at: at(r.jobFinishedAt ?? r.updateAt) }
  if (r.jobStatus === 'failed' || r.jobStatus === 'canceled' || r.jobStatus === 'refused') {
    return { state: 'not_updated', reason: (r.jobError ?? r.jobStatus).slice(0, 40), jobId: r.updateJobId, suggestionCount: null, at: at(r.jobFinishedAt ?? r.updateAt) }
  }
  return { state: 'running', reason: null, jobId: r.updateJobId, suggestionCount: null, at: at(r.updateAt) }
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
    select s.id as "specId", s.slug, s.title, s.type, s.workflow, s.finished_at as "finishedAt", l.created_at as "linkedAt", l.created_by as "linkedBy",
           coalesce(w.total, 0)::int as total, coalesce(w.done, 0)::int as done, coalesce(w.canceled, 0)::int as canceled,
           coalesce(w.statuses, '{}') as statuses,
           l.update_state as "updateState", l.update_reason as "updateReason", l.update_job_id as "updateJobId", l.update_at as "updateAt",
           j.status as "jobStatus", j.error_code as "jobError", j.suggestion_count as "jobSuggestions", j.finished_at as "jobFinishedAt",
           coalesce((select sum(jsonb_array_length(g.source_ref->'requirements')) from spec_suggestions g
                     where g.org_id = l.org_id and g.document_id = l.document_id and g.status = 'pending' and g.source = 'automation' and g.source_ref->>'finishedSpecId' = s.id::text), 0)::int as "requirementsWaiting"
    from spec_feature_links l
    join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
    left join agent_jobs j on j.org_id = l.org_id and j.id = l.update_job_id
    left join lateral (
      select count(*) as total, count(*) filter (where i.status = 'done') as done, count(*) filter (where i.status = 'canceled') as canceled,
             array_agg(distinct i.status) as statuses
      from work_items i where i.org_id = s.org_id and i.spec_id = s.id and ${ofToday(tx, 'i')}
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
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      update: updateOf(r),
      ...(r.requirementsWaiting > 0 ? { requirementsWaiting: r.requirementsWaiting } : {}),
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
        const { spec, features } = await setSpecFeatures(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, body.documentIds, body.expected)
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

    // DOC-2.1: the feature tree (feature-tree.ts)
    'specs.features.tree': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const items = await featureTree(tx, params.projectId, actorOf(ctx).userId)
        const retired = (await retiredFeatures(tx, params.projectId)).map((f) => ({ ...f, retiredAt: f.retiredAt.toISOString() }))
        const room = await shortRoom(tx, params.projectId, actorOf(ctx).userId, 'features', items.length, deps.now())
        return { items, ...(retired.length > 0 ? { retired } : {}), ...(room ? { room } : {}) }
      },
    },

    // DOC-6: what is connected to a feature (feature-connected.ts); the test cases and themes by their own rights
    'specs.features.connected': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const userId = memberIdOf(ctx.principal)
        if (!userId) throw new ApiError('not_found')
        const testsOn = deps.flags.isEnabled('specs.tests', { orgId: params.orgId, userId })
        const { projectId, connected } = await featureConnected(orgScope(ctx).tx, params.documentId, { userId, principal: ctx.principal, testsOn, onePage: fullDepthOn(deps.flags, params.orgId, userId) })
        traceProject(ctx, projectId)
        return connected
      },
    },

    'specs.features.move': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, place } = await moveFeature(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body)
        traceProject(ctx, projectId)
        return place
      },
    },
  }
}
