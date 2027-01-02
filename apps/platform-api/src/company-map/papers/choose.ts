/**
 * Which files a draft of the company map reads (DRF-3): those that somebody names, and those in the folders and the connected sources that they name, as far as its person may open them. What does
 * not count any more, because its source or a person says so, or because another file counts instead, is named and not read.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapDraftPaperChoice, CompanyMapDraftPaperPick } from '@nexgile/platform-client'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { replacementsOf } from '../../knowledge/copies/store.ts'
import { originsOf } from '../../knowledge/origins.ts'
import { hiddenFolders } from '../../knowledge/readers/folders.ts'
import { closedSources } from '../../knowledge/shared/rule.ts'
import { validityMarksOf } from '../../knowledge/validity/store.ts'
import { withdrawnOf } from '../../knowledge/withdrawals/store.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

export interface ChosenPaper {
  fileId: string
  name: string
  /** Of the version that is read now. */
  changedAt: string
  /** From when on it holds, when Knowledge knows it. */
  from: string | null
  isValid: boolean
}

const idsOf = (picks: readonly CompanyMapDraftPaperPick[], kind: CompanyMapDraftPaperPick['kind']): string => textArray(picks.flatMap((pick) => (pick.kind === kind ? [pick.id] : [])))

/** In the order in which they were named, and of a folder or a source the newest first. At most `most`; `more`: how many others there are. */
export async function papersOf(tx: OrgTx, userId: string, picks: readonly CompanyMapDraftPaperPick[], most: number): Promise<{ papers: ChosenPaper[]; more: number }> {
  const rows = await tx.readFilesAs({ userId }, () => tx.named('company_map.papers_chosen')<{ fileId: string; name: string; changedAt: string }>`
    with recursive below (id) as (
      select id from knowledge_folders where org_id = ${tx.orgId} and id = any(${idsOf(picks, 'folder')}::uuid[])
      union select f.id from knowledge_folders f join below b on f.parent_id = b.id where f.org_id = ${tx.orgId})
    select f.id as "fileId", f.name, coalesce(v.source_modified_at, v.uploaded_at, f.updated_at)::date::text as "changedAt" from knowledge_files f
      left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.status <> 'deleted' and (f.id = any(${idsOf(picks, 'file')}::uuid[]) or f.folder_id in (select id from below) or f.source_id = any(${idsOf(picks, 'source')}::uuid[]))
    order by array_position(${idsOf(picks, 'file')}::uuid[], f.id) nulls last, coalesce(v.source_modified_at, v.uploaded_at, f.updated_at) desc, f.id`)
  const open = await readableKnowledgeFiles(tx, userId, rows.map(({ fileId }) => fileId))
  const own = rows.filter(({ fileId }) => open.has(fileId))
  const taken = own.slice(0, most)
  const ids = taken.map(({ fileId }) => fileId)
  const [gone, replaced, holds] = [await withdrawnOf(tx, ids), await replacementsOf(tx, ids), await validityMarksOf(tx, ids)]
  return {
    papers: taken.map((one) => ({ ...one, from: holds.get(one.fileId)?.from ?? null, isValid: !gone.has(one.fileId) && !replaced.has(one.fileId) && holds.get(one.fileId)?.holds !== 'ended' })),
    more: own.length - taken.length,
  }
}

/** Whether each of these is there for this person. Nobody is told which one is not. */
export async function mayChoose(tx: OrgTx, userId: string, picks: readonly CompanyMapDraftPaperPick[]): Promise<number | null> {
  const files = await readableKnowledgeFiles(tx, userId, picks.flatMap(({ kind, id }) => (kind === 'file' ? [id] : [])))
  for (const [at, { kind, id }] of picks.entries()) {
    const isThere = kind === 'file' ? files.has(id) : (await choices(tx, userId, { kind, id })).length > 0
    if (!isThere) return at
  }
  return null
}

const SHOWN = 30
const PLACES_SHOWN = 8
const LOOKED_AT = 400
/** Folders and sources with at least one file that this person may open, and files, by their names. `id`: only this one. */
export async function paperChoices(tx: OrgTx, userId: string, search: string): Promise<CompanyMapDraftPaperChoice[]> {
  const words = search
  const [sources, folders, files] = [await choices(tx, userId, { kind: 'source', words }), await choices(tx, userId, { kind: 'folder', words }), await filesBy(tx, userId, words)]
  // some of each, so that a company with a thousand folders still sees its files
  const few = [...sources, ...folders]
  return [...few, ...files.slice(0, SHOWN - few.length)]
}

async function choices(tx: OrgTx, userId: string, { kind, id = null, words = '' }: { kind: 'folder' | 'source'; id?: string | null; words?: string }): Promise<CompanyMapDraftPaperChoice[]> {
  const isFolder = kind === 'folder'
  const rows = await tx.readFilesAs({ userId }, () => tx.named('company_map.paper_places')<{ id: string; name: string; projectId: string | null; files: string[] }>`
    with recursive places (id, name, project_id, at) as (
      select p.id, p.name, p.project_id, p.id from ${isFolder ? tx.fragment`knowledge_folders` : tx.fragment`knowledge_sources`} p
      where p.org_id = ${tx.orgId} and (${id}::uuid is null or p.id = ${id}::uuid) and ${holdsWords(tx, tx.fragment`p.name`, words)}
      union select p.id, p.name, p.project_id, f.id from places p join knowledge_folders f on f.parent_id = p.at where f.org_id = ${tx.orgId} and ${isFolder})
    select p.id, p.name, p.project_id as "projectId", array_agg(f.id) as files from places p join knowledge_files f on f.org_id = ${tx.orgId} and ${isFolder ? tx.fragment`f.folder_id = p.at` : tx.fragment`f.source_id = p.id`} and f.status <> 'deleted'
    group by p.id, p.name, p.project_id order by lower(p.name), p.id limit ${LOOKED_AT}`)
  const open = await readableKnowledgeFiles(tx, userId, rows.flatMap(({ files }) => files))
  // a name can say as much as a file: whoever may read nothing in a place is not told of it, and of some places nobody is who may not open its page
  const own = rows.map((row) => ({ ...row, files: row.files.filter((file) => open.has(file)).length })).filter(({ files }) => files > 0)
  const shown = await tx.readFilesAs({ userId }, async () => {
    if (!isFolder) {
      const closed = await closedSources(tx)
      return own.filter((row) => !closed.has(row.id))
    }
    // the folders of one project are looked at together, and no more projects than it takes to fill the list
    const closed = new Map<string | null, ReadonlySet<string>>()
    const seen: typeof own = []
    for (const row of own) {
      if (seen.length === PLACES_SHOWN) break
      if (!closed.has(row.projectId)) closed.set(row.projectId, new Set((await hiddenFolders(tx, row.projectId)).keys()))
      if (!closed.get(row.projectId)!.has(row.id)) seen.push(row)
    }
    return seen
  })
  return shown.slice(0, PLACES_SHOWN).map(({ id: place, name, files }) => ({ kind, id: place, name, from: null, files }))
}

async function filesBy(tx: OrgTx, userId: string, words: string): Promise<CompanyMapDraftPaperChoice[]> {
  const rows = await tx.readFilesAs({ userId }, () => tx.named('company_map.paper_files')<{ id: string; name: string }>`
    select f.id, f.name from knowledge_files f where f.org_id = ${tx.orgId} and f.status in ('ready', 'processing') and ${holdsWords(tx, tx.fragment`f.name`, words)}
    order by f.updated_at desc, f.id limit ${LOOKED_AT}`)
  const open = await readableKnowledgeFiles(tx, userId, rows.map(({ id }) => id))
  const own = rows.filter(({ id }) => open.has(id)).slice(0, SHOWN)
  const origins = await originsOf(tx, own.map(({ id }) => id))
  return own.map(({ id, name }) => ({ kind: 'file', id, name, from: originName(origins.get(id)), files: null }))
}
/** "Sales handbook in SharePoint", as a person knows the place. */
export const originName = (origin: { name: string | null; connection?: string | undefined } | undefined): string | null => (origin?.name ? [origin.connection, origin.name].filter(Boolean).join(', ') : null)
