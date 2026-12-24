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
 * export writes it. The addresses that only the web app or the repository can follow (an attached picture or file, a
 * link to another document of the project) are whole addresses in the file (`linksOutside`).
 *
 * Rights: `specs.document.read` on the project (every role), as the project's zip; the route answers 404 for an
 * archived project or one of another organisation. At most 200 specs, 2,000 documents and 50 MB (422
 * `limit_reached`). With `variant` (SCP-10) each document is the text of that variant. Every download is recorded (`specs.repo.combined_downloaded`: the module, how many documents and the
 * file's size, never the text).
 */
import type { OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type CombinedDownloadModule } from '@nexgile/platform-client'
import { combineDocuments, type CombinedDocument, type CombinedGroup, type SpecDocumentKind } from '@nexgile/spec-editor'
import { isGatedFlow, type SpecFlow } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import { translator } from '../doc-files/words.ts'
import { standingSignatures, withSignatures } from '../signatures/print.ts'
import { chosenVariant, variantFileName } from '../variants/store.ts'
import { documentAddress } from '../doc-files/collect.ts'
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

/** A document of the file, without its text. */
export interface CombinedEntry {
  id: string
  specId: string | null
  kind: SpecDocumentKind
  title: string
  name: string | null
  revision: number
  /** Its text is approved (SPC-07). */
  approved: boolean
}

/** A spec with its documents, or one document of the project itself. */
export type CombinedPart = { spec: { id: string; title: string; gated: boolean }; documents: CombinedEntry[] } | { spec: null; documents: [CombinedEntry] }

/** A Postgres array literal (Bun binds a JS array as comma text); the ids are checked by the route's query schema. */
const arrayLiteral = (values: readonly string[]) => `{${values.join(',')}}`

function tooMany(limit: 'specs_per_download' | 'documents_per_download' | 'download_bytes', max: number, message: string): ApiError {
  return new ApiError('limit_reached', message, { details: { limit, max } })
}

const ENTRY = (tx: OrgTx) => tx.fragment`id, spec_id as "specId", kind, title, name, revision::float8 as revision, lock = 'approved' as approved`

/** How a document is called in a file: a spec's by its kind, a project's by its title. */
export const combinedTitle = (d: CombinedEntry): string => (d.specId === null ? d.title || d.name || d.kind : (KIND_TITLES[d.kind] ?? d.kind))

async function specParts(tx: OrgTx, projectId: string, module: 'requirements' | 'specs', specIds: readonly string[] | undefined): Promise<CombinedPart[]> {
  const ids = specIds ? [...new Set(specIds)] : null
  const specs = await tx.named('specs.downloads.combined.specs')<{ id: string; title: string; flow: SpecFlow }>`
    select id, title, workflow ->> 'flow' as flow from specs
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and (${ids === null} or id = any(${arrayLiteral(ids ?? [])}::uuid[]))
    order by updated_at desc, id desc
    limit ${REPO_SYNC_LIMITS.specsPerTransfer + 1}`
  if (specs.length > REPO_SYNC_LIMITS.specsPerTransfer) {
    throw tooMany('specs_per_download', REPO_SYNC_LIMITS.specsPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs: filter the list first.`)
  }
  if (specs.length === 0) return []
  const kinds = module === 'requirements' ? ['requirements', 'bugfix'] : ['requirements', 'bugfix', 'design', 'tasks']
  const docs = await tx.named('specs.downloads.combined.spec_documents')<CombinedEntry>`
    select ${ENTRY(tx)} from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and spec_id = any(${arrayLiteral(specs.map((s) => s.id))}::uuid[]) and kind = any(${arrayLiteral(kinds)}::text[])
    order by spec_id, array_position(array['requirements', 'bugfix', 'design', 'tasks']::text[], kind), id
    limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
  if (docs.length > REPO_SYNC_LIMITS.filesPerTransfer) {
    throw tooMany('documents_per_download', REPO_SYNC_LIMITS.filesPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} documents: filter the list first.`)
  }
  return specs.map((spec) => ({ spec: { id: spec.id, title: spec.title, gated: isGatedFlow(spec.flow) }, documents: docs.filter((d) => d.specId === spec.id) }))
}

async function projectParts(tx: OrgTx, projectId: string, module: 'product' | 'design'): Promise<CombinedPart[]> {
  const docs =
    module === 'design'
      ? await tx.named('specs.downloads.combined.design_documents')<CombinedEntry>`
          select ${ENTRY(tx)} from spec_documents
          where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'system_design' and deleted_at is null
          -- the Design page's order: overview, service, module, then DOC-3's category documents and decisions last
          order by case coalesce(design_scope, 'overview') when 'overview' then 0 when 'service' then 1 when 'module' then 2 when 'category' then 3 else 4 end, name, id
          limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
      : await tx.named('specs.downloads.combined.product_documents')<CombinedEntry>`
          select ${ENTRY(tx)} from spec_documents
          where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null
          order by case kind when 'product' then 0 else 1 end, name, id
          limit ${REPO_SYNC_LIMITS.filesPerTransfer + 1}`
  if (docs.length > REPO_SYNC_LIMITS.filesPerTransfer) {
    throw tooMany('documents_per_download', REPO_SYNC_LIMITS.filesPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} documents.`)
  }
  return docs.map((d) => ({ spec: null, documents: [d] }))
}

/** What the file of `module` holds, in its order, without the texts (SGN-3 makes Word files of the same list). */
export function combinedParts(tx: OrgTx, projectId: string, module: CombinedDownloadModule, specIds?: readonly string[] | undefined): Promise<CombinedPart[]> {
  return module === 'requirements' || module === 'specs' ? specParts(tx, projectId, module, specIds) : projectParts(tx, projectId, module)
}

/**
 * A document's text with links that lead somewhere from a file on somebody's disk: `[plan](/api/v1/orgs/…/attachments/…)`
 * and `[Design](../billing/design.md)` have the address of the web app in front, or in their place.
 */
export function linksOutside(markdown: string, publicUrl: string, documents: ReadonlyMap<string, string>): string {
  const base = publicUrl.replace(/\/$/, '')
  return markdown.replace(/\]\((<?)([^\s()<>]+)(?=[>)\s])/g, (whole, open: string, href: string) => {
    if (/^\/api\/v1\/orgs\/[0-9a-f-]{36}\/attachments\//i.test(href)) return `](${open}${base}${href}`
    const to = documents.get(href)
    return to ? `](${open}${to}` : whole
  })
}

/** Where each document's links to other documents of the project lead in the web app, by document and by the link as it is written. */
async function documentLinks(tx: OrgTx, publicUrl: string, project: { key: string; orgSlug: string }, ids: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const rows = await tx.named('specs.downloads.combined.links')<{ documentId: string; href: string; id: string; kind: string; name: string | null; specSlug: string | null }>`
    select l.document_id::text as "documentId", l.href, d.id::text as id, d.kind, d.name, s.slug as "specSlug" from spec_document_links l
    join spec_documents o on o.org_id = l.org_id and o.id = l.document_id
    join spec_documents d on d.org_id = l.org_id and d.id = l.target_document_id and d.project_id = o.project_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and l.document_id = any(${arrayLiteral(ids)}::uuid[]) and l.kind = 'document'`
  const out = new Map<string, Map<string, string>>()
  for (const { documentId, href, ...d } of rows) {
    const to = documentAddress(publicUrl, project, d)
    if (to !== null) out.set(documentId, (out.get(documentId) ?? new Map<string, string>()).set(href, to))
  }
  return out
}

/** The file of `module`'s documents; 404 for an archived project or one this organisation does not have. */
export async function buildCombinedDownload(
  env: Pick<ArchiveEnv, 'db' | 'events'> & { publicUrl: string },
  orgId: string,
  actor: SpecsChangeActor,
  projectId: string,
  query: { module: CombinedDownloadModule; specIds?: readonly string[] | undefined; variant?: readonly string[] | undefined },
  now: Date = new Date(),
): Promise<CombinedDownload> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [project] = await tx.named('specs.downloads.combined.project')<{ key: string; name: string; orgSlug: string }>`
        select p.key, p.name, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
        where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null`
      if (!project) throw new ApiError('not_found')
      const module = query.module
      const variant = query.variant ? await chosenVariant(tx, projectId, query.variant, 'query.variant') : null
      const parts = await combinedParts(tx, projectId, module, query.specIds)
      const listed = parts.flatMap((part) => part.documents)
      const count = listed.length
      const texts = new Map(
        (
          await tx.named('specs.downloads.combined.texts')<{ id: string; markdown: string }>`
            select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${arrayLiteral(listed.map((d) => d.id))}::uuid[])`
        ).map((d) => [d.id, d.markdown]),
      )
      // SGN-11: who signed a text stands below it
      const signatures = await standingSignatures(tx, listed.flatMap((d) => (d.specId === null ? [] : [d.id])))
      const t = translator()
      const links = await documentLinks(tx, env.publicUrl, project, listed.map((d) => d.id))
      const textOf = (d: CombinedEntry): string => {
        const markdown = linksOutside(texts.get(d.id) ?? '', env.publicUrl, links.get(d.id) ?? new Map())
        return withSignatures(markdown, signatures.get(d.id), t, variant && { name: variant.name, markdown: variant.text(markdown, d.kind, { forOthers: true }).markdown })
      }
      const document = (d: CombinedEntry): CombinedDocument => ({ title: combinedTitle(d), kind: d.kind, markdown: textOf(d) })
      const items = parts.map((part): CombinedDocument | CombinedGroup => (part.spec ? { title: part.spec.title, documents: part.documents.map(document) } : document(part.documents[0])))
      const date = now.toISOString().slice(0, 10)
      const file = combineDocuments({
        title: `${project.name}: ${MODULE_WORDS[module].title}${variant ? ` for ${variant.name}` : ''}`,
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
      return { markdown: file.markdown, fileName: variantFileName(`${project.key.toLowerCase()}-${MODULE_WORDS[module].file}.md`, variant), projectId, documents: file.documents }
    },
    { userId: actor.userId, name: 'specs.downloads.combined' },
  )
}
