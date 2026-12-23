/**
 * RPO-6: a connected repository can have more files than the code index of a workspace has room for (from about 40,000 on
 * the smallest, docs/cloud/code-index.md). The index then takes the folders the project put first, in their order
 * (`spec_project_repositories.code_areas`), then the files nearest the repository's root.
 *
 * - `proposeAreas` says which folders those could be: the ones the project's documents link to, then the ones that
 *   changed most in the last year (`workspace_repositories.index_changes`: a runner counts them in the history of its
 *   clone), until the room is filled.
 * - `codeAreasOfWorkspace` is what a workspace is told with its repositories (`runner.control`): the project's folders,
 *   and those of the area a Reverse engineering run works on now, which the index adds beside the rest.
 *
 * Folder names are the organisation's data: they are answered to whoever may see the project, and never logged or
 * audited.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_AREA_LIMITS, type ProposedCodeArea, type RepositoryCoverage } from '@nexgile/platform-client'
import { areaFinder } from '@nexgile/shared/codebase-index/areas'
import { cleanFolderPath } from '@nexgile/shared/codebase-index/repository-rules'
import { keptStatus, type KeptStatus } from '../../code-index/store.ts'

/** How often the files of a folder changed; '' is the root's own files. */
export interface FolderChanges {
  folder: string
  changes: number
}

/** So many files of a repository are indexed on every workspace (server-core's `INDEX_MIN_FILES`; a test compares both). */
export const INDEX_MIN_FILES = CODE_AREA_LIMITS.alwaysIndexed
/** A proposed folder has at most so many files, and at most an eighth of the room. */
const UNIT_FILES = 5_000
const UNIT_SHARE = 8
const UNIT_MIN_FILES = 200

// ── the files of folders ────────────────────────────────────────────────────

interface Folder {
  files: number
  folders: Map<string, Folder>
}

function folderTree(files: Iterable<string>): Folder {
  const root: Folder = { files: 0, folders: new Map() }
  for (const path of files) {
    let at = root
    at.files++
    for (let from = 0, to = path.indexOf('/'); to >= 0; from = to + 1, to = path.indexOf('/', from)) {
      const name = path.slice(from, to)
      let next = at.folders.get(name)
      if (!next) at.folders.set(name, (next = { files: 0, folders: new Map() }))
      next.files++
      at = next
    }
  }
  return root
}

/** The files of each area, without those of the areas before it. */
export function filesOfAreas(files: Iterable<string>, areas: readonly string[]): number[] {
  const counts = areas.map(() => 0)
  if (areas.length === 0) return counts
  const place = areaFinder(areas)
  for (const path of files) {
    const at = place(path)
    if (at < areas.length) counts[at]!++
  }
  return counts
}

/**
 * The folders a project could put first, for a repository whose code is `files` and an index with room for about `room`
 * of them: none while all have room. The tree is split from the root down into folders of at most an eighth of the room,
 * so that one row is one part of the product and not half of it. Those with the most files that documents link to come
 * first, then those that changed most; a folder with neither is not proposed, because the index goes on with it anyway.
 * What is in `chosen` already is left out.
 */
export function proposeAreas(o: { files: readonly string[]; room: number; linked: Iterable<string>; changes: readonly FolderChanges[] | null; chosen: readonly string[] }): ProposedCodeArea[] {
  if (o.files.length <= o.room) return []
  const most = Math.max(UNIT_MIN_FILES, Math.min(UNIT_FILES, Math.floor(o.room / UNIT_SHARE)))
  const root = folderTree(o.files)
  const units = new Map<string, { files: number; linked: Set<string>; changes: number }>()
  /** The folder of the proposal that holds `path`, or null for a file above them all, or of no folder with code. */
  const unitOf = (path: string, isFolder: boolean) => {
    let at = root
    let to = path.indexOf('/')
    for (let from = 0; ; from = to + 1, to = path.indexOf('/', from)) {
      if (to < 0 && !isFolder) return null
      const next = at.folders.get(path.slice(from, to < 0 ? undefined : to))
      if (!next) return null
      // a folder without folders is not split, however large
      if (next.files <= most || next.folders.size === 0) {
        const name = to < 0 ? path : path.slice(0, to)
        let unit = units.get(name)
        if (!unit) units.set(name, (unit = { files: next.files, linked: new Set(), changes: 0 }))
        return unit
      }
      if (to < 0) return null
      at = next
    }
  }
  const files = new Set(o.files)
  for (const path of o.linked) {
    const clean = path.replace(/\/+$/, '')
    if (clean) unitOf(clean, !files.has(clean))?.linked.add(clean)
  }
  for (const { folder, changes } of o.changes ?? []) {
    const unit = folder ? unitOf(folder, true) : null
    if (unit) unit.changes += changes
  }
  const isChosen = areaFinder(o.chosen)
  const rows = [...units]
    .filter(([path, u]) => (u.linked.size > 0 || u.changes > 0) && isChosen(path) >= o.chosen.length)
    .map(([path, u]): ProposedCodeArea => ({ path, files: u.files, reason: u.linked.size > 0 ? 'documents' : 'changes', linked: u.linked.size, changes: o.changes ? u.changes : null }))
    .sort((a, b) => b.linked - a.linked || (b.changes ?? 0) - (a.changes ?? 0) || (a.path < b.path ? -1 : 1))
  let left = o.room - filesOfAreas(o.files, o.chosen).reduce((sum, n) => sum + n, 0)
  const out: ProposedCodeArea[] = []
  for (const row of rows) {
    if (out.length >= CODE_AREA_LIMITS.proposed || left <= 0) break
    out.push(row)
    left -= row.files
  }
  return out
}

// ── what a runner said ──────────────────────────────────────────────────────

export interface AreaIndex {
  status: KeptStatus | null
  changes: FolderChanges[] | null
}

const FOLDER_CHARS = 1000

function keptChanges(raw: unknown): FolderChanges[] | null {
  if (!Array.isArray(raw)) return null
  return (raw as Array<{ folder?: unknown; changes?: unknown } | null>).filter(
    (r): r is FolderChanges => typeof r?.folder === 'string' && r.folder.length <= FOLDER_CHARS && typeof r.changes === 'number' && r.changes > 0,
  )
}

/** The index of each repository that the project's figures are from: its agent workspace's, else the one heard last. */
export async function areaIndexes(tx: OrgTx, projectId: string, gitRepositoryIds: readonly string[]): Promise<Map<string, AreaIndex>> {
  if (gitRepositoryIds.length === 0) return new Map()
  const rows = await tx.named('specs.code_areas.index')<{ repositoryId: string; status: unknown; changes: unknown }>`
    select distinct on (wr.repository_id) wr.repository_id as "repositoryId", wr.index_status as status, wr.index_changes as changes
    from workspace_repositories wr
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
    where wr.org_id = ${tx.orgId} and wr.repository_id = any(${`{${gitRepositoryIds.join(',')}}`}::uuid[]) and w.state not in ('deleting', 'deleted') and wr.index_updated_at is not null
    order by wr.repository_id, (w.spec_project_id is not distinct from ${projectId}::uuid) desc, wr.index_updated_at desc`
  return new Map(rows.map((r) => [r.repositoryId, { status: r.status ? keptStatus(r.status as Parameters<typeof keptStatus>[0]) : null, changes: keptChanges(r.changes) }]))
}

/** How much of a repository the code search holds, for the coverage; null when it holds all of it or nobody said. */
export function partlyIndexed(index: AreaIndex | undefined): RepositoryCoverage['partlyIndexed'] {
  const s = index?.status
  return s && s.commit !== null && s.truncated ? { files: s.fileCount, total: s.fileTotal, areas: s.areas } : null
}

/** About how many files the index has room for: what it holds when it is full, else all of them. */
export function roomOf(status: KeptStatus | null): number {
  if (!status || status.fileCount === 0) return INDEX_MIN_FILES
  return status.truncated ? Math.max(1, status.fileCount) : Number.POSITIVE_INFINITY
}

// ── what a workspace is told ────────────────────────────────────────────────

export interface WorkspaceAreas {
  first: string[]
  open: string[]
}

/** A run that nobody went on with for so long has no folder open any more. */
export const RUN_OPEN_HOURS = 24
/** Folders of runs that one repository has open at most (the runner's schema takes as many). */
export const OPEN_AREAS = 100

/** The folder of a run's path in the repository `fullName`: `owner/name//folder`, or a path that names no repository. */
export function folderInRepository(path: string, fullName: string): string | null {
  const at = path.indexOf('//')
  if (at >= 0 && path.slice(0, at).toLowerCase() !== fullName.toLowerCase()) return null
  // an agent may write a folder as `src/billing/**`
  return cleanFolderPath((at >= 0 ? path.slice(at + 2) : path).replace(/\/\*+$/, ''))
}

/**
 * The folders each repository of a workspace is indexed first with, by its id; a repository without any is not in it.
 *
 * - A project's agent workspace follows its project. Any other workspace serves whoever opens it, so it follows a list
 *   only when every project that has the repository and put folders first chose the same.
 * - The areas of a Reverse engineering run whose scope is confirmed are open in the agent workspace of its project, until
 *   the run is done or was left for a day.
 */
export async function codeAreasOfWorkspace(tx: OrgTx, workspaceId: string, now: Date): Promise<Map<string, WorkspaceAreas>> {
  const rows = await tx.named('specs.code_areas.workspace')<{ repositoryId: string; fullName: string; areas: string[]; runAreas: Array<{ paths?: unknown } | null> | null }>`
    select c.git_repository_id as "repositoryId", r.full_name as "fullName", c.code_areas as areas,
      case when w.spec_project_id is null then null else (
        select run.state->'scope'->'areas' from spec_workflow_runs run
        where run.org_id = c.org_id and run.project_id = c.project_id and run.workflow = 'reverse_engineering' and run.updated_at > ${new Date(now.getTime() - RUN_OPEN_HOURS * 3_600_000)}
          and run.state->>'step' <> 'done' and run.state->'scope'->'confirmed' = 'true'::jsonb and jsonb_typeof(run.state->'scope'->'areas') = 'array'
      ) end as "runAreas"
    from workspaces w
    join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = w.id
    join spec_project_repositories c on c.org_id = w.org_id and c.git_repository_id = wr.repository_id and (w.spec_project_id is null or c.project_id = w.spec_project_id)
    join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
    join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId}
    order by c.git_repository_id, c.id`
  const byRepository = new Map<string, { lists: string[][]; open: string[] }>()
  for (const r of rows) {
    const known = byRepository.get(r.repositoryId) ?? { lists: [], open: [] }
    if (r.areas.length > 0) known.lists.push(r.areas)
    for (const area of r.runAreas ?? []) {
      for (const path of Array.isArray(area?.paths) ? (area.paths as unknown[]) : []) {
        const folder = typeof path === 'string' ? folderInRepository(path, r.fullName) : null
        if (folder && !known.open.includes(folder) && known.open.length < OPEN_AREAS) known.open.push(folder)
      }
    }
    byRepository.set(r.repositoryId, known)
  }
  const out = new Map<string, WorkspaceAreas>()
  for (const [repositoryId, { lists, open }] of byRepository) {
    const first = lists.length > 0 && lists.every((l) => JSON.stringify(l) === JSON.stringify(lists[0])) ? lists[0]! : []
    if (first.length > 0 || open.length > 0) out.set(repositoryId, { first, open })
  }
  return out
}
