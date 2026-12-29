/**
 * One-file downloads (EDT-6): a page's documents as one Markdown file with a title, the date, a table of contents and
 * each document's accepted text, its headings moved down (`combineDocuments`, packages/spec-editor/src/combine.ts).
 *
 * | `module`       | The page     | Documents, in the page's order                                                     |
 * |----------------|--------------|------------------------------------------------------------------------------------|
 * | `requirements` | Specs        | Each spec's requirements or bugfix document, under the spec's name; then the features |
 * | `specs`        | Specs        | Each spec's requirements or bugfix, design and tasks documents, under its name     |
 * | `product`      | Product      | The product documents, then the steering documents, by name                        |
 * | `design`       | Design       | The system design documents: overview, service, module, each by name               |
 * | `complete`     | Specs        | DOC-7: the complete specification: the project's documents and each spec's; then the features |
 *
 * QAL-2: what the product does today stands in the project's features, and in a system that others built nowhere else. So the requirements and
 * the complete specification end with them, under the heading Features, in the order of their tree. A filter of the Specs page and one folder hold none.
 *
 * DOC-7: in a project with folders, the specs (and in `complete` the documents too) come in the order of its index: a heading for each
 * folder, with the line that says what belongs in it, and the numbers of the index before the titles; what is in no folder comes last.
 * `folderId` keeps one folder with what is in it, under the numbers it has in the whole. A folder with nothing of the file in it is left out.
 *
 * Without folders specs come most recently changed first, as the Specs page lists them; `specIds` keeps the ones the page's filter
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
import { combineDocuments, type CombinedDocument, type CombinedFolder, type CombinedGroup, type CombinedItem, type SpecDocumentKind } from '@nexgile/spec-editor'
import { isGatedFlow, type SpecFlow } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { arrangeContents, contentsKey, folderPath } from '@nexgile/spec-model/spec-contents'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { recordSpecsEvent } from '../activity.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { readFolders, readItems } from '../folders/store.ts'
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
  complete: { file: 'specification', title: 'Specification' },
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

/** DOC-7: where a part is in the index: its number, and the folders above it from the top; empty for what is in none. */
export interface CombinedPlace {
  number: string
  folders: Array<{ id: string; number: string; name: string; description: string | null }>
}

/** A spec with its documents, or one document of the project itself. `place`: in a project with folders. */
export type CombinedPart = ({ spec: { id: string; title: string; gated: boolean }; documents: CombinedEntry[] } | { spec: null; documents: [CombinedEntry] }) & { place?: CombinedPlace }

/** One folder of the specification, as a file of it is called. */
export interface ChosenFolder {
  number: string
  name: string
}

/** Which part of a page a file holds. */
export interface CombinedChoice {
  specIds?: readonly string[] | undefined
  folderId?: string | undefined
}

/** A Postgres array literal (Bun binds a JS array as comma text); the ids are checked by the route's query schema. */
const arrayLiteral = (values: readonly string[]) => `{${values.join(',')}}`

function tooMany(limit: 'specs_per_download' | 'documents_per_download' | 'download_bytes', max: number, message: string): ApiError {
  return new ApiError('limit_reached', message, { details: { limit, max } })
}

const ENTRY = (tx: OrgTx) => tx.fragment`id, spec_id as "specId", kind, title, name, revision::float8 as revision, lock = 'approved' as approved`

/** How a document is called in a file: a spec's by its kind, a project's by its title. */
export const combinedTitle = (d: CombinedEntry): string => (d.specId === null ? d.title || d.name || d.kind : (KIND_TITLES[d.kind] ?? d.kind))

async function specParts(tx: OrgTx, projectId: string, module: 'requirements' | 'specs' | 'complete', specIds: readonly string[] | undefined): Promise<CombinedPart[]> {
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
          order by case coalesce(design_scope, 'overview') when 'overview' then 0 when 'service' then 1 when 'module' then 2 when 'category' then 3 when 'feature' then 4 else 5 end, name, id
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

/** QAL-2: the features under a heading of their own, as the last chapter. */
const FEATURES: CombinedPlace = { number: '', folders: [{ id: 'features', number: '', name: 'Features', description: null }] }

async function featureParts(tx: OrgTx, projectId: string): Promise<CombinedPart[]> {
  const order = arrangeFeatures(await liveFeatures(tx, projectId)).map((f) => f.id)
  if (order.length > REPO_SYNC_LIMITS.filesPerTransfer) throw tooMany('documents_per_download', REPO_SYNC_LIMITS.filesPerTransfer, `One file holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} documents.`)
  const docs = await tx.named('specs.downloads.combined.features')<CombinedEntry>`
    select ${ENTRY(tx)} from spec_documents where org_id = ${tx.orgId} and id = any(${arrayLiteral(order)}::uuid[])`
  const byId = new Map(docs.map((d) => [d.id, d]))
  return order.flatMap((id): CombinedPart[] => {
    const d = byId.get(id)
    return d ? [{ spec: null, documents: [d], place: FEATURES }] : []
  })
}

/** What the file of `module` holds, in its order, without the texts (SGN-3 makes Word files of the same list). */
export const combinedParts = async (tx: OrgTx, projectId: string, module: CombinedDownloadModule, choice: CombinedChoice = {}): Promise<CombinedPart[]> => (await combinedContents(tx, projectId, module, choice)).parts

/** The same, with the folder that was chosen. */
export async function combinedContents(tx: OrgTx, projectId: string, module: CombinedDownloadModule, choice: CombinedChoice): Promise<{ parts: CombinedPart[]; folder: ChosenFolder | null }> {
  if (module === 'product' || module === 'design') return { parts: await projectParts(tx, projectId, module), folder: null }
  const features = (module === 'requirements' || module === 'complete') && !choice.specIds && choice.folderId === undefined ? await featureParts(tx, projectId) : []
  const folders = await readFolders(tx, projectId)
  if (choice.folderId !== undefined && !folders.some((f) => f.id === choice.folderId)) throw new ApiError('not_found')
  if (folders.length === 0) return { folder: null, parts: [...(module === 'complete' ? await documentParts(tx, projectId) : []), ...(await specParts(tx, projectId, module, choice.specIds)), ...features] }

  const index = arrangeContents(folders, (await readItems(tx, projectId)).filter((i) => i.live))
  const numbers = new Map(index.flatMap((row) => (row.folder ? [[row.folder.id, row.number]] : [])))
  const places = new Map<string, CombinedPlace>()
  for (const row of index) {
    if (!row.item) continue
    const above = folderPath(folders, row.parentId)
    if (choice.folderId === undefined || above.some((f) => f.id === choice.folderId)) places.set(contentsKey(row.item), { number: row.number, folders: above.map((f) => ({ id: f.id, number: numbers.get(f.id) ?? '', name: f.name, description: f.description })) })
  }
  const keyOf = (part: CombinedPart) => (part.spec ? contentsKey({ kind: 'spec', id: part.spec.id }) : contentsKey({ kind: 'document', id: part.documents[0].id }))
  const inFolder = [...places.keys()].filter((key) => key.startsWith('spec:')).map((key) => key.slice('spec:'.length))
  const specIds = choice.folderId === undefined ? choice.specIds : inFolder.filter((id) => !choice.specIds || choice.specIds.includes(id))
  const parts = [...(module === 'complete' ? await documentParts(tx, projectId) : []), ...(await specParts(tx, projectId, module, specIds))]
  const order = new Map([...places.keys()].map((key, i) => [key, i]))
  const chosen = folders.find((f) => f.id === choice.folderId)
  return {
    folder: chosen ? { number: numbers.get(chosen.id) ?? '', name: chosen.name } : null,
    parts: [
      ...parts.flatMap((part): CombinedPart[] => {
        const place = places.get(keyOf(part))
        return place ? [{ ...part, place }] : []
      }).sort((a, b) => order.get(keyOf(a))! - order.get(keyOf(b))!),
      ...features,
    ],
  }
}

/** The project's name, and the folder that was chosen, in front of what a file holds. */
export const combinedFileTitle = (project: string, folder: ChosenFolder | null, words: string): string => `${project}: ${folder ? `${numbered(folder.number, folder.name)}: ` : ''}${words}`

/** The file's name without its extension: `shop-specification`, and of one folder `shop-specification-2-1-checkout`. */
export function combinedFileStem(projectKey: string, module: CombinedDownloadModule, folder: ChosenFolder | null): string {
  const of = folder ? [folder.number.replaceAll('.', '-'), slugifySpecName(folder.name)].filter(Boolean).join('-') : ''
  return [projectKey.toLowerCase(), MODULE_WORDS[module].file, of].filter(Boolean).join('-').slice(0, 100).replace(/-+$/, '')
}

/** The project's own documents in the file of the complete specification: product, steering, then system design. */
const documentParts = async (tx: OrgTx, projectId: string): Promise<CombinedPart[]> => [...(await projectParts(tx, projectId, 'product')), ...(await projectParts(tx, projectId, 'design'))]

/** The folders that begin before `part`, which comes after `before`: those above it that are not above that one, with their levels. */
export function foldersBegun(before: CombinedPart | undefined, part: CombinedPart): Array<CombinedPlace['folders'][number] & { level: number }> {
  const [was, now] = [before?.place?.folders ?? [], part.place?.folders ?? []]
  const same = now.findIndex((f, i) => was[i]?.id !== f.id)
  return same < 0 ? [] : now.slice(same).map((f, i) => ({ ...f, level: same + i + 1 }))
}

/** `2.1 Checkout`; the name alone where there is no number. */
export const numbered = (number: string | undefined, title: string): string => (number ? `${number} ${title}` : title)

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

/** The parts under a heading for each folder above them; without folders as they are. */
function inChapters(parts: readonly CombinedPart[], item: (part: CombinedPart) => CombinedItem): CombinedItem[] {
  const top: CombinedItem[] = []
  const open: CombinedItem[][] = [top]
  parts.forEach((part, i) => {
    for (const folder of foldersBegun(parts[i - 1], part)) {
      const inside: CombinedItem[] = []
      const chapter: CombinedFolder = { folder: numbered(folder.number, folder.name), text: folder.description, items: inside }
      open.length = folder.level
      open.at(-1)!.push(chapter)
      open.push(inside)
    }
    open.length = 1 + (part.place?.folders.length ?? 0)
    open.at(-1)!.push(item(part))
  })
  return top
}

/** The file of `module`'s documents; 404 for an archived project or one this organisation does not have. */
export async function buildCombinedDownload(
  env: Pick<ArchiveEnv, 'db' | 'events'> & { publicUrl: string },
  orgId: string,
  actor: SpecsChangeActor,
  projectId: string,
  query: CombinedChoice & { module: CombinedDownloadModule; variant?: readonly string[] | undefined },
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
      const { parts, folder } = await combinedContents(tx, projectId, module, query)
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
      const document = (d: CombinedEntry, number?: string): CombinedDocument => ({ title: combinedTitle(d), kind: d.kind, markdown: textOf(d), ...(number ? { number } : {}) })
      const item = (part: CombinedPart): CombinedDocument | CombinedGroup =>
        part.spec ? { title: numbered(part.place?.number, part.spec.title), documents: part.documents.map((d) => document(d)) } : document(part.documents[0], part.place?.number)
      const items = inChapters(parts, item)
      const date = now.toISOString().slice(0, 10)
      const file = combineDocuments({
        title: combinedFileTitle(project.name, folder, `${MODULE_WORDS[module].title}${variant ? ` for ${variant.name}` : ''}`),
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
      return { markdown: file.markdown, fileName: variantFileName(`${combinedFileStem(project.key, module, folder)}.md`, variant), projectId, documents: file.documents }
    },
    { userId: actor.userId, name: 'specs.downloads.combined' },
  )
}
