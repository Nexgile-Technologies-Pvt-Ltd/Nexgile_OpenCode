/**
 * The deleted documents of a project itself (product, steering, system design, skill and feature documents) and the deleted API contracts
 * of its specs: listed for 30 days and brought back, as a deleted spec is (specs.ts). `deleteProjectDoc` (project-docs.ts) and
 * `deleteContract` only mark a document; its text, versions, comments, sources, rules, confirmations and its place among the folders stay
 * until `specs.purge` removes it. A contract comes back by `restoreContract` (contracts/store.ts), and is not listed while its spec is
 * deleted.
 *
 * What the delete changed around it is put back:
 * - a feature stands in the tree where it was, and the sub-features that moved up are below it again (`putBack`, feature-tree.ts);
 * - the demands that its rules answered are answered again (`followDeletedDocuments`);
 * - the design of a feature that went with it is there again (DGN-5);
 * - links to the file of a system design document lead to the document again (`documentAtPath`);
 * - its goals are measured again.
 *
 * The name and the export path of a document of the project stayed taken, so neither can clash. It is refused with 409 `conflict` when it is not deleted (`not_deleted`:
 * somebody else was faster), or when its feature has another design meanwhile (`feature_has_design`), with 409 `limit_reached` when the
 * project is full, and with 404 after the 30 days. Who may delete a document may see the list and restore: Admins and Owners.
 */
import type { OrgTx } from '@nexgile/db'
import { type DeletedDocument, PROJECT_LEVEL_DOC_KINDS, type RestoredDocument, type SPECS_PROJECT_DOCS_ROUTES } from '@nexgile/platform-client'
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { decodeCursor } from '../modules/orgs/store.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { restoreContract } from './contracts/store.ts'
import { followDeletedDocuments } from './demands/link-rows.ts'
import { documentAtPath } from './design-docs/store.ts'
import { putBack } from './feature-tree.ts'
import { followGoalsInTx, hasGoalDocumentKind } from './goals/follow.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from './http.ts'
import { checkRoom, documentCounts, lockProject, PROJECT_DOC_COLUMNS, type ProjectDocRow } from './project-docs.ts'
import { pageOf, type PageOf, type PageRequest } from './reads.ts'
import { signedContract } from './signatures/keep.ts'
import { DEFAULT_STEERING_ROOT, purgeDateOf, SPECS_RETENTION_DAYS, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'

const KINDS = `{${PROJECT_LEVEL_DOC_KINDS.join(',')}}`

type DeletedRow = Pick<DeletedDocument, 'id' | 'kind' | 'name' | 'title' | 'specTitle'> & { deletedAt: Date; isSigned: boolean }

/** The documents deleted after `since`, the last deleted first. */
export async function listDeletedDocuments(tx: OrgTx, projectId: string, since: Date, page: PageRequest): Promise<PageOf<DeletedRow>> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.project_docs.list_deleted')<DeletedRow & { us: string }>`
    select d.id, d.kind, coalesce(d.name, '') as name, d.title, s.title as "specTitle", d.deleted_at as "deletedAt", d.kind = 'contract' and ${signedContract(tx)} as "isSigned",
      (extract(epoch from d.deleted_at) * 1000000)::bigint::text as us
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at > ${since}
      and ((d.spec_id is null and d.kind = any(${KINDS}::text[])) or (d.kind = 'contract' and s.deleted_at is null))
      and (${after?.us ?? null}::bigint is null
           or (d.deleted_at, d.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by d.deleted_at desc, d.id desc
    limit ${page.limit + 1}`
  return pageOf(rows, page.limit, (r) => r.id, ({ us: _us, ...document }) => document)
}

const roomOf = (kind: string) => (kind === 'system_design' ? 'design' : kind === 'skill' || kind === 'feature' ? kind : 'project')

export async function restoreDocument(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, documentId: string): Promise<RestoredDocument> {
  await lockProject(tx, projectId)
  const [found] = await tx.named('specs.project_docs.lock_deleted')<ProjectDocRow & { deletedAt: Date | null; isRetired: boolean }>`
    select ${PROJECT_DOC_COLUMNS(tx)}, deleted_at as "deletedAt", retired_at is not null as "isRetired" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${documentId} and (kind = 'contract' or (spec_id is null and kind = any(${KINDS}::text[]))) for no key update`
  if (!found) throw new ApiError('not_found')
  if (!found.deletedAt) throw new ApiError('conflict', 'The document is not deleted.', { details: { reason: 'not_deleted' } })
  const now = ctx.now()
  if (purgeDateOf(found.deletedAt).getTime() <= now) throw new ApiError('not_found')
  const answer = { id: documentId, kind: found.kind as RestoredDocument['kind'], name: found.name ?? '', title: found.title, subFeatures: 0 }
  if (found.specId) {
    await restoreContract(tx, ctx, actor, { id: documentId, specId: found.specId, name: answer.name })
    return answer
  }
  if (found.designFeatureId) {
    const [other] = await tx.named('specs.project_docs.design_since')<{ id: string }>`
      select id from spec_documents where org_id = ${tx.orgId} and design_feature_id = ${found.designFeatureId} and deleted_at is null limit 1`
    if (other) throw new ApiError('conflict', 'The feature got another design meanwhile.', { details: { reason: 'feature_has_design', documentId: other.id } })
  }
  // a retired feature takes no room, and stays retired
  if (!found.isRetired) checkRoom(ctx, await documentCounts(tx, projectId), 1, roomOf(found.kind))
  const at = new Date(now)
  await tx.named('specs.project_docs.restore')`update spec_documents set deleted_at = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${documentId}`
  const who = eventActor(actor)
  const isLiveFeature = found.kind === 'feature' && !found.isRetired
  const subFeatures = isLiveFeature ? await putBack(tx, projectId, documentId) : 0
  const hasDesign = found.kind === 'feature' && (await restoreItsDesign(tx, ctx, actor, projectId, documentId, found.deletedAt))
  if (isLiveFeature) await followDeletedDocuments(tx, ctx, who, { documentId }, false)
  const isDesign = found.kind === 'system_design'
  if (isDesign) await documentAtPath(tx, projectId, found.exportPath ?? defaultDesignExportPath(DEFAULT_STEERING_ROOT, found.name ?? ''), documentId)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: isDesign ? 'specs.design_document.restored' : 'specs.project_document.restored',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...who,
    data: isDesign ? { project_id: projectId, scope: found.designScope ?? 'overview' } : { project_id: projectId, kind: found.kind as 'product' | 'steering' | 'skill' | 'feature' },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  await touchProject(tx, projectId, at)
  if (hasGoalDocumentKind(found.kind)) await followGoalsInTx(tx, ctx, who, projectId, at)
  return { ...answer, subFeatures, ...(hasDesign ? { withDesign: true as const } : {}) }
}

/** Brings back the design that was deleted with its feature, at the same moment; not one that somebody deleted by itself, and none beside a newer one. */
async function restoreItsDesign(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, featureId: string, deletedAt: Date): Promise<boolean> {
  const [design] = await tx.named('specs.project_docs.design_deleted_with')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.design_feature_id = ${featureId} and d.deleted_at = ${deletedAt}
      and not exists (select 1 from spec_documents o where o.org_id = d.org_id and o.design_feature_id = d.design_feature_id and o.deleted_at is null)`
  if (design) await restoreDocument(tx, ctx, actor, projectId, design.id)
  return design !== undefined
}

type R = Pick<typeof SPECS_PROJECT_DOCS_ROUTES, 'specs.projectDocs.listDeleted' | 'specs.projectDocs.restore'>

export function deletedDocumentHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.projectDocs.listDeleted': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const since = new Date(deps.now() - SPECS_RETENTION_DAYS * 86_400_000)
        const page = await listDeletedDocuments(orgScope(ctx).tx, params.projectId, since, query)
        return {
          items: page.items.map(({ deletedAt, isSigned, ...document }) => ({ ...document, deletedAt: deletedAt.toISOString(), purgeAfter: purgeDateOf(deletedAt).toISOString(), ...(isSigned ? { staysStored: true as const } : {}) })),
          nextCursor: page.nextCursor,
        }
      },
    },

    'specs.projectDocs.restore': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const restored = await restoreDocument(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.documentId.toLowerCase())
        traceProject(ctx, params.projectId)
        return restored
      },
    },
  }
}
