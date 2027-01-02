/** What the projects of Studio have of the company map, in the database (CMP-5). Every function runs in the caller's organisation transaction, and row-level security leaves out a project that is shut to them. */
import type { OrgTx } from '@nexgile/db'
import type { SharedEntry } from '@nexgile/agent-spec/library'
import { STUDIO_SHARED_KINDS, type StudioSharedKey, type StudioSharedKind } from '@nexgile/platform-client'
import { reaches } from '../access/store.ts'
import { memberMay } from '../../authz/own-roles.ts'
import { textList, uuidList } from '../lists.ts'

export interface ProjectEntry extends StudioSharedKey {
  title: string
  content: SharedEntry
  /** The documents that it names and that are kept here: from the name to the file in Knowledge. */
  documents: Record<string, string>
}

/** The things, objects, links, numbers and words of the package, as the map of the project has read them. The caller has brought that map to the newest version (`currentMap`). */
export async function entriesOf(tx: OrgTx, projectId: string): Promise<ProjectEntry[]> {
  const rows = await tx.named('studio.company_map.entries')<{ kind: StudioSharedKind; id: string; title: string; content: string; documents: Record<string, string> | null }>`
    select e.kind, e.entry_id as id, e.title, e.content::text as content, e.about::jsonb -> 'documents' as documents from studio_map_entries e
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.in_package and e.state <> 'removed' and e.kind = any(${textList(tx, STUDIO_SHARED_KINDS)}) order by e.title, e.kind, e.entry_id`
  return rows.map(({ content, documents, ...row }) => ({ ...row, content: JSON.parse(content) as SharedEntry, documents: documents ?? {} }))
}

/** Everybody who can open the project and is in the organisation. */
export async function readersOf(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('studio.company_map.readers')<{ id: string }>`
    select m.user_id as id from memberships m where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${memberMay(tx, 'studio.project.view')} and ${reaches(tx, projectId, 'look')}`
  return rows.map(({ id }) => id)
}

/** How a package names these people, by their ids: with the address with which they sign in. */
export async function addressesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = ids.length === 0 ? [] : await tx.named('studio.company_map.addresses')<{ id: string; email: string | null }>`
    select u.id, u.primary_email::text as email from users u join memberships m on m.user_id = u.id where m.org_id = ${tx.orgId} and u.id = any(${uuidList(tx, ids)})`
  return new Map(rows.flatMap(({ id, email }) => (email === null ? [] : [[id, email]])))
}

/** Projects with a copy that this person may open, by their names, and how many there are. */
export async function projectsWithCopies(tx: OrgTx, limit: number): Promise<{ projects: Array<{ id: string; title: string }>; more: number }> {
  const rows = await tx.named('studio.company_map.projects')<{ id: string; title: string; all: number }>`
    select p.id, p.title, count(*) over ()::int as "all" from studio_projects p
    where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and exists (select 1 from company_map_uses u where u.org_id = p.org_id and u.part = 'studio' and u.target_id = p.id::text)
    order by lower(p.title), p.id limit ${limit}`
  return { projects: rows.map(({ id, title }) => ({ id, title })), more: (rows[0]?.all ?? 0) - rows.length }
}

/** The line of each file that says which text of the map it is a copy of, in the newest version of the project or in `version`. Read out of the files alone, so nobody waits for a save to be read. */
export function copiesInFiles(tx: OrgTx, projectId: string, version?: number): Promise<Array<{ path: string; at: string }>> {
  return tx.named('studio.company_map.in_files')<{ path: string; at: string }>`
    select f.path, substring(f.content from '(?:^|\n)company_map:[ ]*[''"]?([0-9T:.+Z-]{10,40})') as at from studio_files f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and ${version === undefined ? tx.fragment`f.to_version is null` : tx.fragment`f.from_version <= ${version} and (f.to_version is null or f.to_version > ${version})`} and f.path ~ '^ontology/(?:objects|things|links|numbers|words)/[^/]+\.yaml$' and f.content ~ '(?:^|\n)company_map:[ ]*[''"]?[0-9]'`
}

/** Everybody whose words stand in a version of each of these files. None of them approves it in the map. */
export async function writersOfFiles(tx: OrgTx, projectId: string, paths: readonly string[]): Promise<Map<string, string[]>> {
  const rows = paths.length === 0 ? [] : await tx.named('studio.company_map.writers')<{ path: string; ids: string[] }>`
    select f.path, jsonb_agg(distinct w) as ids from studio_files f join studio_versions v on v.org_id = f.org_id and v.project_id = f.project_id and v.version = f.from_version cross join unnest(v.written_by || v.created_by) w
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.path = any(${textList(tx, paths)}) and w is not null group by f.path`
  return new Map(rows.map(({ path, ids }) => [path, ids]))
}
