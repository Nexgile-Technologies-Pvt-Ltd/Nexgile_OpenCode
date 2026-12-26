/**
 * RPO-8: what the Design page, the notices and `get_code_coverage` say about new code without a document: the rows of
 * `uncovered_code` without what the documents link by now, with the names people know them by.
 */
import type { OrgTx } from '@nexgile/db'
import { NEW_CODE_LIMITS, type NewCode, type NewCodeFolder, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isDatabaseCopy } from '../code-imports/kinds.ts'
import { readProject, type ProjectLinks } from '../design-docs/coverage.ts'
import { commitPage } from '../repo-sync/host-pages.ts'
import { readsFilesOf } from '../repo-sync/store.ts'
import { foldersOfProject, noticesOf, uncoveredNow, type StoredFolder } from './store.ts'

interface Page {
  provider: SpecsRepositoryProvider
  fullName: string
  htmlUrl: string | null
}

async function pagesOf(tx: OrgTx, projectId: string): Promise<Map<string, Page>> {
  const rows = await tx.named('specs.new_code.repositories')<Page & { id: string }>`
    select c.id, r.provider, r.full_name as "fullName", r.html_url as "htmlUrl"
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  return new Map(rows.map((r) => [r.id, r]))
}

async function namesOf(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map()
  const rows = await tx.named('specs.new_code.people')<{ id: string; name: string | null }>`
    select id, display_name as name from users where id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify([...new Set(userIds)])}::text::jsonb)))`
  return new Map(rows.flatMap((r) => (r.name ? [[r.id, r.name.slice(0, 200)] as const] : [])))
}

function folderJson(row: StoredFolder, page: Page, people: ReadonlyMap<string, string>): NewCodeFolder {
  return {
    id: row.id,
    repositoryId: row.repositoryId,
    repository: page.fullName,
    provider: page.provider,
    folder: row.folder,
    files: row.files.length + row.more,
    names: row.files.slice(0, NEW_CODE_LIMITS.files),
    firstCommit: row.firstCommit,
    commitUrl: commitPage(page, row.firstCommit),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastAddedAt: row.lastAddedAt.toISOString(),
    leftOut: row.leftOutAt && row.leftOutReason ? { at: row.leftOutAt.toISOString(), by: (row.leftOutBy && people.get(row.leftOutBy)) || null, reason: row.leftOutReason } : null,
  }
}

/** RPO-15: folders of a fork wait for nothing: the documents describe its base. */
const notOfForks = (rows: readonly StoredFolder[], project: Pick<ProjectLinks, 'repositories'>) => rows.filter((r) => !project.repositories.some((c) => c.id === r.repositoryId && c.forkOf))

/** The folders that wait for a document now, the longest waiting first; none for a project whose documents link no code. */
export async function waitingFolders(tx: OrgTx, projectId: string, project?: ProjectLinks): Promise<StoredFolder[]> {
  const links = project ?? (await readProject(tx, projectId))
  return links.links.length === 0 ? [] : uncoveredNow(notOfForks(await foldersOfProject(tx, projectId), links), links).filter((r) => !r.leftOut)
}

/**
 * The answer of `specs.newCode.list`. `also`: links that a document has since a moment ago, before they are stored with
 * its other links.
 */
export async function newCodeView(tx: OrgTx, projectId: string, enabled: boolean, also: ProjectLinks['links'] = []): Promise<NewCode> {
  const settings = await noticesOf(tx, projectId)
  if (!settings) throw new ApiError('not_found')
  const nothing = (state: NewCode['state']): NewCode => ({ state, folders: [], more: 0, leftOut: [], settings })
  if (!enabled) return nothing('off')
  const project = await readProject(tx, projectId)
  // the definitions of a database are no code of the project, and a repository on another host has no pushes to look at
  if (!project.repositories.some((r) => !isDatabaseCopy(r) && readsFilesOf(r.provider))) return nothing('no_repository')
  const links = [...project.links, ...also]
  if (links.length === 0) return nothing('no_links')
  const pages = await pagesOf(tx, projectId)
  const rows = uncoveredNow(notOfForks(await foldersOfProject(tx, projectId), project), { links }).filter((r) => pages.has(r.repositoryId))
  const open = rows.filter((r) => !r.leftOut)
  const left = rows.filter((r) => r.leftOut).sort((a, b) => (b.leftOutAt?.getTime() ?? 0) - (a.leftOutAt?.getTime() ?? 0))
  const shownLeft = left.slice(0, NEW_CODE_LIMITS.folders)
  const people = await namesOf(tx, shownLeft.flatMap((r) => (r.leftOutBy ? [r.leftOutBy] : [])))
  const json = (r: StoredFolder) => folderJson(r, pages.get(r.repositoryId)!, people)
  return {
    state: 'ready',
    folders: open.slice(0, NEW_CODE_LIMITS.folders).map(json),
    more: Math.max(0, open.length - NEW_CODE_LIMITS.folders),
    leftOut: shownLeft.map(json),
    settings,
  }
}
