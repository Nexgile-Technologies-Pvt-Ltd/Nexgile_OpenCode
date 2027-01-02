/**
 * RPO-10: the release a project document describes (`spec_documents.code_release_id`, docs/specs/design-documents.md "A
 * document about a release"). The code links of such a document are checked at the branch, tag or commit the release
 * names in each repository, not at the default branch, so a document about release 5 stays right while `main` moves on
 * (a frozen release that names `main` itself stands for the commit of that moment, ../releases/frozen-commits.ts):
 *
 * - `releaseOfDocument` is what the link check and the coverage read of it (link-check.ts, coverage.ts).
 * - A push to the default branch checks no such document again; a push to a release's branch or tag does, and so does its
 *   deletion (`checkDocumentsOfRef`, push-rechecks.ts), a change of what the release names, and its deletion
 *   (`checkDocumentsOfRelease`, ../releases/store.ts).
 * - Nothing of its links is suggested or commented on: a release's code does not move.
 *
 * A document whose release was deleted keeps it until a person takes it away: its links then say that the release is
 * gone, and the document stays as it is. While the kill switch `specs.code_releases` is off no release can be set and
 * these documents' links are not checked: what was found stays, with the commit it was found at.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { DocumentRelease } from '@nexgile/platform-client'
import { isCodeReleaseRef, type CodeReleaseRef, type CodeReleaseRefType } from '@nexgile/shared/protocol'
import { ApiError } from '../../http/errors.ts'
import { ofClosedProject } from '../authz.ts'
import { readAt } from '../releases/frozen-commits.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { LINK_CHECK_JOB, LINK_CHECK_MAX_ATTEMPTS } from './link-job.ts'

/** The kinds of project documents that can describe a release. */
const KINDS: ReadonlySet<string> = new Set(['product', 'steering', 'system_design', 'feature'])

/** What `spec_documents d` names as its release; null without one. */
export async function documentReleaseOf(tx: OrgTx, documentId: string): Promise<DocumentRelease | null> {
  const [row] = await tx.named('specs.design_docs.release')<DocumentRelease>`
    select r.id, r.name, (r.deleted_at is not null) as deleted
    from spec_documents d join spec_releases r on r.org_id = d.org_id and r.id = d.code_release_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId}`
  return row ?? null
}

/** The code a release names, by the project's connection; empty for one that is deleted. */
export async function releaseRefs(tx: OrgTx, releaseId: string): Promise<Map<string, CodeReleaseRef>> {
  const at = readAt(tx)
  const rows = await tx.named('specs.design_docs.release_refs')<{ repositoryId: string; type: CodeReleaseRefType; name: string }>`
    select c.repository_id as "repositoryId", ${at.type} as type, ${at.name} as name
    from spec_release_repositories c join spec_releases r on r.org_id = c.org_id and r.id = c.release_id
    join spec_project_repositories p on p.org_id = c.org_id and p.id = c.repository_id
    join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
    where c.org_id = ${tx.orgId} and c.release_id = ${releaseId} and r.deleted_at is null and c.repository_id is not null`
  return new Map(rows.map(({ repositoryId, ...ref }) => [repositoryId, ref] as const).filter(([, ref]) => isCodeReleaseRef(ref)))
}

/** The project's documents that describe a release, not the project as it is today. */
export async function documentsAboutReleases(tx: OrgTx, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.design_docs.about_releases')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and code_release_id is not null and deleted_at is null`
  return new Set(rows.map((r) => r.id))
}

export interface ReleaseOfDocument extends DocumentRelease {
  refs: Map<string, CodeReleaseRef>
}

/** The release of a document with the code it names; null for a document of the project as it is today. */
export async function releaseOfDocument(tx: OrgTx, documentId: string): Promise<ReleaseOfDocument | null> {
  const release = await documentReleaseOf(tx, documentId)
  return release && { ...release, refs: await releaseRefs(tx, release.id) }
}

/**
 * Sets the release a project document describes, or none (`null`), and queues a check of its links at the new place.
 * 404 for a release that is not the project's or is deleted, 409 `not_project_document` for a spec's document, a skill or
 * a knowledge file.
 */
export async function setDocumentRelease(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, releaseId: string | null): Promise<{ projectId: string; release: DocumentRelease | null }> {
  // the release before the document, as for whoever deletes the release
  const [known] = releaseId === null ? [] : await tx.named('specs.design_docs.release_known')<{ projectId: string }>`
    select project_id as "projectId" from spec_releases where org_id = ${tx.orgId} and id = ${releaseId} and deleted_at is null for key share`
  const [doc] = await tx.named('specs.design_docs.release_lock')<{ projectId: string; kind: string; specId: string | null; releaseId: string | null }>`
    select project_id as "projectId", kind, spec_id as "specId", code_release_id as "releaseId"
    from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null for no key update`
  if (!doc) throw new ApiError('not_found')
  if (doc.specId !== null || !KINDS.has(doc.kind)) throw new ApiError('conflict', 'Only a product, steering, system design or feature document can describe a release.', { details: { reason: 'not_project_document' } })
  if (doc.releaseId === releaseId) return { projectId: doc.projectId, release: await documentReleaseOf(tx, documentId) }
  if (releaseId !== null && known?.projectId !== doc.projectId) throw new ApiError('not_found', 'The project has no such release.')
  const at = new Date(ctx.now())
  await tx.named('specs.design_docs.release_set')`update spec_documents set code_release_id = ${releaseId}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${documentId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.document.release_changed',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: doc.projectId, release_id: releaseId, previous_release_id: doc.releaseId },
    meta: actor.meta,
  })
  await queueChecks(tx, [documentId], at, `rel:${releaseId ?? 'none'}:${at.getTime()}`)
  return { projectId: doc.projectId, release: await documentReleaseOf(tx, documentId) }
}

/** Jobs are queued only in the transaction of the change, so this queue never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('link checks of a release are queued in the transaction of the change only')
    },
  }),
)

/** Queues a check of each document that has code links; `key` says what for, once for each document. */
async function queueChecks(tx: OrgTx, documentIds: readonly string[], runAt: Date, key: string): Promise<void> {
  for (const documentId of documentIds) await IN_TX.enqueue({ kind: LINK_CHECK_JOB, payload: { documentId }, dedupeKey: `specs-links:${documentId}:${key}`, runAt, maxAttempts: LINK_CHECK_MAX_ATTEMPTS }, tx)
}

/** Checks the links of the documents that describe a release again: what it names changed, or it was deleted. Once for each version of it. */
export async function checkDocumentsOfRelease(tx: OrgTx, releaseId: string, at: Date): Promise<number> {
  const rows = await tx.named('specs.design_docs.release_documents')<{ id: string; version: number }>`
    select d.id, r.version
    from spec_documents d join spec_releases r on r.org_id = d.org_id and r.id = d.code_release_id
    where d.org_id = ${tx.orgId} and d.code_release_id = ${releaseId} and d.deleted_at is null order by d.id`
  if (rows[0]) await queueChecks(tx, rows.map((r) => r.id), at, `rel:${releaseId}:${rows[0].version}`)
  return rows.length
}

/**
 * Checks the links of the documents that describe a release on this branch or tag of a Git repository again, after a push
 * to it or its deletion (`commit` null). Once for each commit it came to.
 */
export async function checkDocumentsOfRef(tx: OrgTx, o: { gitRepositoryId: string; ref: CodeReleaseRef; commit: string | null; at: Date; delivery: string }): Promise<number> {
  const at = readAt(tx)
  const rows = await tx.named('specs.design_docs.release_ref_documents')<{ id: string }>`
    select distinct d.id
    from spec_project_repositories p
    join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
    join spec_release_repositories c on c.org_id = p.org_id and c.repository_id = p.id
    join spec_releases r on r.org_id = c.org_id and r.id = c.release_id and r.deleted_at is null
    join spec_documents d on d.org_id = r.org_id and d.code_release_id = r.id and d.deleted_at is null
    where p.org_id = ${tx.orgId} and p.git_repository_id = ${o.gitRepositoryId} and ${at.type} = ${o.ref.type} and ${at.name} = ${o.ref.name}
      and not ${ofClosedProject(tx, tx.fragment`p.org_id`, tx.fragment`p.project_id`)}
    order by d.id`
  // a branch can be deleted, come back and be deleted again: a deletion is known by its delivery
  await queueChecks(tx, rows.map((r) => r.id), o.at, `ref:${o.commit ?? `gone:${o.delivery}`}`)
  return rows.length
}
