/**
 * One-file downloads (EDT-6): a page's documents as one Markdown file with a title, the date, a table of contents and
 * each document's accepted text, its headings moved down (`combineDocuments`, packages/spec-editor/src/combine.ts).
 *
 * | `module`       | The page     | Documents, in the page's order                                                     |
 * |----------------|--------------|------------------------------------------------------------------------------------|
 * | `requirements` | Specs        | Each spec's requirements or bugfix document, under the spec's name                 |
 * | `specs`        | Specs        | Each spec's requirements or bugfix, design and tasks documents, under its name     |
 * | `product`      | Product      | The product documents, then the steering documents, by name                        |
 * | `design`       | Design       | The system design documents: overview, service, module, each by name               |
 *
 * Specs come most recently changed first, as the Specs page lists them; `specIds` keeps the ones the page's filter
 * shows (an id that is not a live spec of this project is left out: it may have been deleted since, and another
 * project's id says nothing about that project). Deleted specs and documents are never in the file. The text is the
 * document's stored Markdown, which holds the accepted text (a pending suggestion's insertion is not in it), as an
 * export writes it.
 *
 * Rights: `specs.document.read` on the project (every role), as the project's zip; the route answers 404 for an
 * archived project or one of another organisation. At most 200 specs, 2,000 documents and 50 MB (422
 * `limit_reached`). Every download is recorded (`specs.repo.combined_downloaded`: the module, how many documents and the
 * file's size, never the text).
 */
import type { OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type CombinedDownloadModule } from '@nexgile/platform-client'
import { combineDocuments, type CombinedDocument, type CombinedGroup, type SpecDocumentKind } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import { recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { ArchiveEnv } from './archive.ts'

/** The file's name for each module after the project's key, and the words of its title. */
const MODULE_WORDS: Record<CombinedDownloadModule, { file: string; title: string }> = {
  requirements: { file: 'requirements', title: 'Requirements' },
  specs: { file: 'specs', title: 'Specs' },
  product: { file: 'product', title: 'Product documents' },
  design: { file: 'design', title: 'System design' },
}

/** A spec's documents as the contents name them. */
const KIND_TITLES: Partial<Record<SpecDocumentKind, string>> = { requirements: 'Requirements', bugfix: 'Bugfix', design: 'Design', tasks: 'Tasks' }

export interface CombinedDownload {
  markdown: string
  fileName: string
  projectId: string
  documents: number
}

interface DocRow {
  id: string
  specId: string | null
  kind: SpecDocumentKind
  title: string
  name: string | null
  markdown: string
}

/** A Postgres array literal (Bun binds a JS array as comma text); the ids are checked by the route's query schema. */
const arrayLiteral = (values: readonly string[]) => `{${values.join(',')}}`

function tooMany(limit: 'specs_per_download' | 'documents_per_download' | 'download_bytes', max: number, message: string): ApiError {
  return new ApiError('limit_reached', message, { details: { limit, max } })
}

async function specItems(tx: OrgTx, projectId: string, module: 'requirements' | 'specs', specIds: readonly string[] | undefined): Promise<CombinedGroup[]> {
  const ids = specIds ? [...new Set(specIds)] : null
  const specs = await tx.named('specs.downloads.combined.specs')<{ id: string; title: string }>`
    select id, title from specs
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and (${ids === null} or id = any(${arrayLiteral(ids ?? [])}::uuid[]))
    order by updated_at desc, id desc
    limit ${REPO_SYNC_LIMITS.specsPerTransfer + 1}`
  if (specs.length > REPO_SYNC_LIMITS.specsPerTransfer) {
    throw tooMany('specs_per_download', REPO_SYNC_LIMITS.specsPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs: filter the list first.`)
  }
  if (specs.length === 0) return []
  const kinds = module === 'requirements' ? ['requirements', 'bugfix'] : ['requirements', 'bugfix', 'design', 'tasks']
  const docs = await tx.named('specs.downloads.combined.spec_documents')<DocRow>`
    select id, spec_id as "specId", kind, title, name, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and spec_id = any(${arrayLiteral(specs.map((s) => s.id))}::uuid[]) and kind = any(${arrayLiteral(kinds)}::text[])
    order by spec_id, array_position(array['requirements', 'bugfix', 'design', 'tasks']::text[], kind), id
    limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
  if (docs.length > REPO_SYNC_LIMITS.filesPerTransfer) {
    throw tooMany('documents_per_download', REPO_SYNC_LIMITS.filesPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} documents: filter the list first.`)
  }
  return specs.map((spec) => ({
    title: spec.title,
    documents: docs.filter((d) => d.specId === spec.id).map((d): CombinedDocument => ({ title: KIND_TITLES[d.kind] ?? d.kind, kind: d.kind, markdown: d.markdown })),
  }))
}

async function projectDocItems(tx: OrgTx, projectId: string, module: 'product' | 'design'): Promise<CombinedDocument[]> {
  const docs =
    module === 'design'
      ? await tx.named('specs.downloads.combined.design_documents')<DocRow>`
          select id, spec_id as "specId", kind, title, name, markdown from spec_documents
          where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'system_design' and deleted_at is null
          -- the Design page's order: overview, service, module, then DOC-3's category documents and decisions last
          order by case coalesce(design_scope, 'overview') when 'overview' then 0 when 'service' then 1 when 'module' then 2 when 'category' then 3 else 4 end, name, id
          limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
      : await tx.named('specs.downloads.combined.product_documents')<DocRow>`
          select id, spec_id as "specId", kind, title, name, markdown from spec_documents
          where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null
          order by case kind when 'product' then 0 else 1 end, name, id
          limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
  if (docs.length > REPO_SYNC_LIMITS.filesPerTransfer) {
    throw tooMany('documents_per_download', REPO_SYNC_LIMITS.filesPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} documents.`)
  }
  return docs.map((d) => ({ title: d.title || d.name || d.kind, kind: d.kind, markdown: d.markdown }))
}

/** The file of `module`'s documents; 404 for an archived project or one this organisation does not have. */
export async function buildCombinedDownload(
  env: Pick<ArchiveEnv, 'db' | 'events'>,
  orgId: string,
  actor: SpecsChangeActor,
  projectId: string,
  query: { module: CombinedDownloadModule; specIds?: readonly string[] | undefined },
  now: Date = new Date(),
): Promise<CombinedDownload> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [project] = await tx.named('specs.downloads.combined.project')<{ key: string; name: string }>`
        select key, name from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null`
      if (!project) throw new ApiError('not_found')
      const module = query.module
      const items = module === 'requirements' || module === 'specs' ? await specItems(tx, projectId, module, query.specIds) : await projectDocItems(tx, projectId, module)
      const count = items.reduce((n, item) => n + ('documents' in item ? item.documents.length : 1), 0)
      const date = now.toISOString().slice(0, 10)
      const file = combineDocuments({
        title: `${project.name}: ${MODULE_WORDS[module].title}`,
        subtitle: `Downloaded on ${date}: ${count === 1 ? '1 document' : `${count} documents`}.`,
        contentsHeading: 'Contents',
        items,
      })
      const bytes = Buffer.byteLength(file.markdown)
      if (bytes > REPO_SYNC_LIMITS.archiveBytes) throw tooMany('download_bytes', REPO_SYNC_LIMITS.archiveBytes, 'The file would be larger than 50 MB: filter the list first.')
      await recordSpecsEvent(tx, env.events, {
        projectId,
        verb: 'specs.repo.combined_downloaded',
        objectType: 'spec_project',
        objectId: projectId,
        source: actor.source,
        actorUserId: actor.userId,
        data: { module, documents: file.documents, bytes },
      })
      return { markdown: file.markdown, fileName: `${project.key.toLowerCase()}-${MODULE_WORDS[module].file}.md`, projectId, documents: file.documents }
    },
    { userId: actor.userId, name: 'specs.downloads.combined' },
  )
}
