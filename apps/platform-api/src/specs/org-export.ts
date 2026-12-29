/**
 * The specs of an organisation in its export (SPC-13, OPS-07's `registerExportPart`, #1132): the part `specs` writes
 * every specs project's documents as the files a connected repository gets (repo-sync/layout.ts), under
 * `specs/<project key>/repository/`: `nexgile/specs/<spec>/requirements.md`, `design.md`, `tasks.md`, `api/<file>` and
 * `workflow.json`, and the product, steering and system design documents, features and skills at theirs. In a
 * repository the folder `nexgile` is `.nexgile` (an entry of the archive never starts with a dot).
 *
 * KNW-2: the pages of Knowledge that the person who asked may open are there too, as folders with an `index.md`: a project's under
 * `nexgile/knowledge/`, the organisation's own under `specs/organisation/knowledge/`. Uploaded files are in `objects/`.
 *
 * Unlike an export to a repository it stops at no limit and at nothing it finds: an archived project is in it too, and
 * what looks like a credential is masked as in every part. A deleted spec's or document's text is in the table files
 * only. Everything that is not a file of its own (versions, suggestions, comments, work items, approvals, …) is in
 * `tables/<table>.jsonl` (privacy/export-spec-tables.ts).
 */
import { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { KNOWLEDGE_EXPORT_ROOT } from '@nexgile/spec-model/knowledge-tree'
import { pagesForArchive } from '../knowledge/tree/export-pages.ts'
import { linksInExport } from '../knowledge/tree/export-paths.ts'
import { asWhoAsked } from '../privacy/export-tables.ts'
import { registerExportPart, safeSegment, type ExportPartContext } from '../privacy/index.ts'
import { projectDocumentPath, projectDocumentText, specFiles, type LayoutDocument, type SpecType } from './repo-sync/layout.ts'

export const SPECS_EXPORT_PART = 'specs'
/** Specs, and project documents, one transaction reads: an API contract holds up to 2 MB. */
export const SPECS_EXPORT_PAGE = 20

const ROOTS = { specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }

interface SpecRow {
  id: string
  slug: string
  title: string
  type: SpecType
  workflow: unknown
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

type DocumentRow = LayoutDocument & { specId: string | null }

/** Where a file of the repository goes in the archive: safe segments, `.nexgile` as `nexgile`, and `-2`, `-3`, … for a name taken. */
export function archivePath(projectKey: string, path: string, taken: Set<string>): string {
  const segments = path.split('/').filter(Boolean).map((s) => safeSegment(s.replace(/^\.(?=[^.])/, '')))
  const last = segments.pop() ?? '_'
  const dot = last.lastIndexOf('.')
  const [stem, extension] = dot > 0 ? [last.slice(0, dot), last.slice(dot)] : [last, '']
  const folder = ['specs', safeSegment(projectKey), 'repository', ...segments].join('/')
  let out = `${folder}/${last}`
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${folder}/${stem}-${n}${extension}`
  taken.add(out.toLowerCase())
  return out
}

/** The pages of Knowledge of a project, or of the organisation (null), at their places in the tree. */
async function writePages(ctx: ExportPartContext, orgId: string, projectId: string | null, write: (path: string, text: string) => void): Promise<number> {
  const read = { name: 'specs.org_export.pages', ...asWhoAsked(ctx) }
  const { documentIds, pathOf } = await ctx.db.withOrg(orgId, (tx) => pagesForArchive(tx, projectId, ctx.userId, safeSegment), read)
  for (let at = 0; at < documentIds.length; at += SPECS_EXPORT_PAGE) {
    if (ctx.signal.aborted) throw new Error('the job was taken over')
    const some = documentIds.slice(at, at + SPECS_EXPORT_PAGE)
    const texts = await ctx.db.withOrg(orgId, (tx) => tx.named('specs.org_export.pages')<{ id: string; markdown: string }>`select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(some)}::uuid[]) and deleted_at is null order by id`, read)
    for (const { id, markdown } of texts) write(pathOf.get(id)!, linksInExport(markdown, pathOf.get(id)!, pathOf))
  }
  return documentIds.length
}

/** The part: project by project, its specs by name, then its own documents and its pages of Knowledge. */
export async function specsOrgPart(ctx: ExportPartContext): Promise<void> {
  const orgId = ctx.orgId
  if (!orgId) return
  const read = { name: 'specs.org_export', ...asWhoAsked(ctx) }
  const projects = await ctx.db.withOrg(
    orgId,
    (tx) => tx.named('specs.org_export.projects')<{ id: string; key: string }>`select id, key from spec_projects where org_id = ${tx.orgId} order by key, id`,
    read,
  )
  let specCount = 0
  let documentCount = 0
  let pageCount = await writePages(ctx, orgId, null, (path, text) => ctx.archive.addText(`specs/organisation/knowledge/${path}`, redactSecretsInText(text)))
  for (const project of projects) {
    const taken = new Set<string>()
    const write = (path: string, text: string) => ctx.archive.addText(archivePath(project.key, path, taken), redactSecretsInText(text))

    for (let after: SpecRow | null = null; ; ) {
      if (ctx.signal.aborted) throw new Error('the job was taken over')
      const last: SpecRow | null = after
      const page: { specs: SpecRow[]; documents: DocumentRow[] } = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const specs = await tx.named('specs.org_export.specs')<SpecRow>`
            select id, slug, title, type, workflow from specs
            where org_id = ${tx.orgId} and project_id = ${project.id} and deleted_at is null
              and (${last?.id ?? null}::uuid is null or (slug, id) > (${last?.slug ?? null}::text, ${last?.id ?? null}::uuid))
            order by slug, id limit ${SPECS_EXPORT_PAGE}`
          const documents = await tx.named('specs.org_export.spec_documents')<DocumentRow>`
            select id, spec_id as "specId", kind, name, markdown, revision::float8 as revision, export_path as "exportPath" from spec_documents
            where org_id = ${tx.orgId} and project_id = ${project.id} and deleted_at is null and spec_id = any(${uuidArray(specs.map((s) => s.id))}::uuid[])
            order by kind, name, id`
          return { specs, documents }
        },
        read,
      )
      for (const spec of page.specs) {
        const own = page.documents.filter((d) => d.specId === spec.id)
        for (const file of specFiles(ROOTS, { ...spec, documents: own })) write(file.path, file.content)
        specCount++
        documentCount += own.length
      }
      if (page.specs.length < SPECS_EXPORT_PAGE) break
      after = page.specs[page.specs.length - 1]!
    }

    for (let after: string | null = null; ; ) {
      if (ctx.signal.aborted) throw new Error('the job was taken over')
      const last: string | null = after
      const documents: DocumentRow[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('specs.org_export.project_documents')<DocumentRow>`
          select id, spec_id as "specId", kind, name, markdown, revision::float8 as revision, export_path as "exportPath" from spec_documents
          where org_id = ${tx.orgId} and project_id = ${project.id} and deleted_at is null and spec_id is null
            and kind in ('product', 'steering', 'system_design', 'skill', 'feature')
            and (${last}::uuid is null or id > ${last}::uuid)
          order by id limit ${SPECS_EXPORT_PAGE}`,
        read,
      )
      for (const doc of documents) {
        const path = projectDocumentPath(ROOTS, doc)
        if (path === null) continue
        write(path, projectDocumentText(doc))
        documentCount++
      }
      if (documents.length < SPECS_EXPORT_PAGE) break
      after = documents[documents.length - 1]!.id
    }
    pageCount += await writePages(ctx, orgId, project.id, (path, text) => write(`${KNOWLEDGE_EXPORT_ROOT}/${path}`, text))
  }
  ctx.count('specProjects', projects.length)
  ctx.count('specs', specCount)
  ctx.count('specDocuments', documentCount)
  ctx.count('knowledgePages', pageCount)
}

let registered = false

/** Adds the part to every organisation's export; once per process (main.ts, at startup of the worker role). */
export function registerSpecsOrgExportPart(): void {
  if (registered) return
  registerExportPart('org', SPECS_EXPORT_PART, specsOrgPart)
  registered = true
}
