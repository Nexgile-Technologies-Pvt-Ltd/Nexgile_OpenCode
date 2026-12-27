/**
 * The project's own documents a cloud run's thread gets with its task (HND-02): a spec's design often says no more than
 * "see the system design "Water notices service"", and in a repository the project's documents were never exported to,
 * the thread could not read what the names, routes and rules are. It gets, as they are now:
 *
 * - each steering, system design and product document that the item's brief or the spec's documents name (by its title,
 *   by its file) or link;
 * - each steering and product document that holds for all work (`inclusion: always`, also one with no front matter, as
 *   the desktop agent reads them), and a system design whose front matter says so.
 *
 * Those named come first. Each is cut at `WORK_ITEM_SPEC_DOCUMENT_MAX`; what does not fit in
 * `WORK_ITEM_PROJECT_DOCUMENTS_MAX` documents and `WORK_ITEM_PROJECT_DOCUMENTS_MAX_CHARS` characters is named instead.
 * When an export with the project's documents was merged to the branch, the branch has them: then only those go that
 * were written, changed or added since (#1816: a merged export leaves each document's text as the repository's sync
 * state), and the task says that the branch's copy is older.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_PROJECT_DOCUMENTS_MAX, WORK_ITEM_PROJECT_DOCUMENTS_MAX_CHARS, WORK_ITEM_SPEC_DOCUMENT_MAX, type WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import type { RunRow } from './store.ts'

/** The front matter's `inclusion`, read from the document's first characters. */
const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const INCLUSION = /^inclusion:[ \t]*["']?(always|fileMatch|manual|auto)["']?[ \t]*(?:#.*)?$/m
const HEAD_CHARS = 4_000

const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ')
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether `text` names the document: its file (`water-notices-service.md`), or its title as whole words. A title of one
 * word ("Technology") is a word of any text, so it counts only in quotes, bold, code or as a link's text. Pure.
 */
export function namesDocument(text: string, doc: { name: string | null; title: string }): boolean {
  const t = plain(text)
  if (doc.name && new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped(plain(doc.name))}\\.md(?![\\p{L}\\p{N}_-])`, 'u').test(t)) return true
  const title = plain(doc.title).trim()
  if (!title) return false
  if (title.includes(' ')) return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(title)}(?![\\p{L}\\p{N}_])`, 'u').test(t)
  return new RegExp(`["“”„«'‘’\`*\\[]${escaped(title)}["“”»'‘’\`*\\]]`, 'u').test(t)
}

/** Whether the document holds for all work of the project, whatever the files. Pure. */
export function holdsAlways(kind: string, head: string): boolean {
  const inclusion = FRONT_MATTER.exec(head)?.[1]?.match(INCLUSION)?.[1]
  return inclusion === 'always' || (!inclusion && kind !== 'system_design')
}

type Input = WorkItemThreadInput

export async function runProjectDocuments(tx: OrgTx, run: Pick<RunRow, 'projectId' | 'repositoryId'>, input: { specId: string | null; baseBranch: string | null; texts: readonly string[] }): Promise<Pick<Input, 'projectDocuments' | 'projectDocumentsNewer' | 'projectDocumentsLeftOut'>> {
  const exported = await tx.named('handoff.project_documents_exported')<{ connectionId: string }>`
    select e.repository_id as "connectionId" from spec_exports e join spec_project_repositories c on c.id = e.repository_id and c.org_id = e.org_id
    where e.org_id = ${tx.orgId} and e.project_id = ${run.projectId} and c.git_repository_id = ${run.repositoryId} and e.status = 'merged'
      and e.include_project_documents and (${input.baseBranch}::text is null or e.base_branch = ${input.baseBranch})
    limit 1`
  const connectionId = exported[0]?.connectionId ?? null
  const all = await tx.named('handoff.project_documents')<{ id: string; kind: string; name: string | null; title: string; head: string; linked: boolean }>`
    select d.id, d.kind, d.name, d.title, left(d.markdown, ${HEAD_CHARS}) as head,
           exists (select 1 from spec_document_links l join spec_documents f on f.id = l.document_id and f.org_id = l.org_id
                   where l.org_id = d.org_id and l.target_document_id = d.id and f.spec_id = ${input.specId}::uuid and f.deleted_at is null) as linked
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${run.projectId} and d.spec_id is null and d.kind in ('steering', 'system_design', 'product')
      and d.deleted_at is null and d.retired_at is null and d.markdown ~ '[^[:space:]]'
      and (${connectionId}::uuid is null or not exists (select 1 from spec_sync_states s
             where s.org_id = d.org_id and s.document_id = d.id and s.repository_id = ${connectionId}::uuid and s.base_markdown = d.markdown))
    order by lower(d.title), d.id`
  const named = all.filter((d) => d.linked || input.texts.some((text) => namesDocument(text, d)))
  const chosen = [...named, ...all.filter((d) => !named.includes(d) && holdsAlways(d.kind, d.head))]
  if (chosen.length === 0) return {}
  const documents: Array<NonNullable<Input['projectDocuments']>[number]> = []
  const leftOut: string[] = []
  let room = WORK_ITEM_PROJECT_DOCUMENTS_MAX_CHARS
  for (const d of chosen) {
    const [row] = documents.length < WORK_ITEM_PROJECT_DOCUMENTS_MAX ? await tx.named('handoff.project_document')<{ markdown: string }>`select markdown from spec_documents where id = ${d.id} and org_id = ${tx.orgId}` : []
    const size = Math.min(row?.markdown.length ?? Infinity, WORK_ITEM_SPEC_DOCUMENT_MAX)
    if (!row || size > room) {
      leftOut.push(d.title)
      continue
    }
    room -= size
    documents.push({ kind: d.kind, title: d.title, markdown: row.markdown })
  }
  return { projectDocuments: documents, ...(connectionId ? { projectDocumentsNewer: true } : {}), ...(leftOut.length > 0 ? { projectDocumentsLeftOut: leftOut } : {}) }
}
