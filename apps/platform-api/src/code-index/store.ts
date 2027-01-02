/**
 * What platform-api keeps of each repository's code index (SAG-07), on PLT-07's `workspace_repositories` row
 * (migration 0047): the commit the runner's index answers from, the commit pushed while the runner was stopped and how
 * many pushes since, the runner's last status (`index_status`, cleaned by `keptStatus`) and when it was heard.
 * Every function runs in the organisation's transaction (row-level security).
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_INDEX_AREAS, CODE_REPOSITORY_ERRORS, type CodeRepositoryError } from '@nexgile/platform-client'
import { LEFT_OUT_GROUPS, LEFT_OUT_REASONS, type LeftOut, type LeftOutReason, type ReadAsText } from '@nexgile/shared/codebase-index/file-rules'
import { isSubmodulePath, SUBMODULE_LIMITS, SUBMODULE_STATES, type Submodule, type SubmoduleState } from '@nexgile/shared/codebase-index/git-pointers'
import type { CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'

/** A folder of `KeptStatus.areas`: its files, and how many of them are indexed. */
export interface KeptArea {
  folder: string
  open: boolean
  files: number
  indexed: number
}

/** The status fields platform-api keeps (the runner's folder, its watcher and Git's own text are left out). */
export interface KeptStatus {
  state: 'idle' | 'indexing' | 'ready' | 'error'
  fileCount: number
  chunkCount: number
  symbolCount: number
  /** RPO-6: the files it would hold with room for all; null from a runner that does not say. */
  fileTotal: number | null
  truncated: boolean
  /** HLP-4: while the files are read, how many of them were looked at; absent when nothing says so. */
  progress?: { done: number; total: number }
  /** HLP-4: why the clone, or its newest fetch, failed. */
  checkoutError?: CodeRepositoryError
  /** RPO-6: the folders that come first while there is not room for all, and those a run works on (`open`). */
  areas: KeptArea[]
  commit: string | null
  /** When the index last changed (ms, the runner's clock). */
  updatedAt: number | null
  lastError: { code: string; message: string; at: number } | null
  /** The files the index did not take, by reason (CIX-1); null from a runner that did not count them. */
  leftOut: LeftOut | null
  /** The submodules of the checkout and what became of each (RPO-11); empty from a runner that does not say. */
  submodules: Submodule[]
}

/** A repository row of a workspace with its code index columns. */
export interface IndexRow {
  workspaceId: string
  repositoryId: string
  fullName: string
  defaultBranch: string | null
  removed: boolean
  position: number
  commit: string | null
  pendingCommit: string | null
  pendingPushes: number
  status: KeptStatus | null
  updatedAt: Date | null
}

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const STATES = new Set(['idle', 'indexing', 'ready', 'error'])
const ERROR_CODE = /^[a-z][a-z_]{0,39}$/
/** What a runner calls the failures of a clone, by the names of one opened on demand. */
const CHECKOUT_ERRORS: ReadonlyMap<unknown, CodeRepositoryError> = new Map<unknown, CodeRepositoryError>([...CODE_REPOSITORY_ERRORS.map((code) => [code, code] as const), ['disk_full', 'low_disk']])
/** `index_status.lastError.message` (and anything kept from the runner's words): at most this many characters. */
export const ERROR_MESSAGE_CHARS = 200

const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, 2_147_483_647) : 0)
const time = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null)

/**
 * The status as platform-api keeps and shows it: known states and counts only, the commit when it is a commit id, and
 * `lastError` as a code and at most 200 characters passed through `redactSecretsInText` with anything shaped like a
 * path removed (OPS-07: no repository paths in stored errors). `areas` are folders that the project or a run chose, with
 * counts. `leftOut` keeps known reasons, counts, and labels that
 * are an extension, a type or one folder's name; `submodules` keeps folders and the names of repositories, never an address. The runner's `root`, `watching` and `error` (the indexer's own text) are not
 * kept.
 */
export function keptStatus(s: Partial<CodeIndexRepoStatus>): KeptStatus {
  const e = s.lastError
  const code = e && typeof e.code === 'string' && ERROR_CODE.test(e.code) ? e.code : null
  return {
    state: typeof s.state === 'string' && STATES.has(s.state) ? (s.state as KeptStatus['state']) : 'error',
    fileCount: count(s.fileCount),
    chunkCount: count(s.chunkCount),
    symbolCount: count(s.symbolCount),
    fileTotal: typeof s.fileTotal === 'number' ? count(s.fileTotal) : null,
    truncated: s.truncated === true,
    ...(s.progress && count(s.progress.total) > 0 ? { progress: { done: Math.min(count(s.progress.done), count(s.progress.total)), total: count(s.progress.total) } } : {}),
    ...(CHECKOUT_ERRORS.has(s.checkoutError) ? { checkoutError: CHECKOUT_ERRORS.get(s.checkoutError)! } : {}),
    areas: keptAreas(s.areas),
    commit: typeof s.commit === 'string' && COMMIT.test(s.commit) ? s.commit : null,
    updatedAt: time(s.updatedAt),
    lastError: code ? { code, message: cleanMessage(typeof e!.message === 'string' ? e!.message : ''), at: time(e!.at) ?? 0 } : null,
    leftOut: keptLeftOut(s.leftOut),
    submodules: keptSubmodules(s.submodules),
  }
}

/** What was left out as every answer has it: a runner says nothing of files read as plain text when there are none. */
export const answeredLeftOut = (leftOut: LeftOut | null | undefined): Required<LeftOut> | null => (leftOut ? { ...leftOut, asText: leftOut.asText ?? [] } : null)

const REASONS: ReadonlySet<unknown> = new Set(LEFT_OUT_REASONS)
/** An extension with its dot, or one folder's name: no separator, no control character. */
const LABEL = /^[^\\/\u0000-\u001f\u007f]{0,64}$/

/** The runner's counts of what was left out, with only what a count can be; null when they are not usable. */
function keptLeftOut(raw: unknown): LeftOut | null {
  if (!raw || typeof raw !== 'object') return null
  const { files, groups, asText: rows } = raw as { files?: unknown; groups?: unknown; asText?: unknown }
  if (!Array.isArray(groups)) return null
  const kept: LeftOut['groups'] = []
  for (const g of groups.slice(0, LEFT_OUT_GROUPS) as Array<Record<string, unknown> | null>) {
    if (!g || !REASONS.has(g.reason) || count(g.files) === 0) continue
    kept.push({ reason: g.reason as LeftOutReason, label: typeof g.label === 'string' && LABEL.test(g.label) ? g.label : null, files: count(g.files) })
  }
  const asText: ReadAsText[] = []
  for (const r of (Array.isArray(rows) ? rows : []).slice(0, LEFT_OUT_GROUPS) as Array<Record<string, unknown> | null>) {
    if (r && typeof r.label === 'string' && LABEL.test(r.label) && count(r.files) > 0) asText.push({ label: r.label, files: count(r.files) })
  }
  return { files: count(files), groups: kept, ...(asText.length > 0 ? { asText } : {}) }
}

const SUBMODULE_STATE: ReadonlySet<unknown> = new Set(SUBMODULE_STATES)
/** Of all their names together; the column's check allows 256 KB for the whole status. */
const SUBMODULES_BYTES = 40_000
/** A repository's name, or a host's: what an address of a Git host has, so no user, password or query. */
const NAME = /^[\w.~+%-]+(?::\d{1,5})?(?:\/[\w.~+%-]+)*$/

/** The submodules, as the runner worked them out; a row that is none is left out. */
function keptSubmodules(raw: unknown): Submodule[] {
  if (!Array.isArray(raw)) return []
  const out: Submodule[] = []
  let bytes = 0
  const name = (value: unknown): string | null => (typeof value === 'string' && value.length <= SUBMODULE_LIMITS.addressChars && NAME.test(value) ? value : null)
  for (const s of raw.slice(0, SUBMODULE_LIMITS.perRepository) as Array<Record<string, unknown> | null>) {
    if (typeof s?.path !== 'string' || !isSubmodulePath(s.path) || !s.path.isWellFormed() || !SUBMODULE_STATE.has(s.state)) continue
    const kept: Submodule = { path: s.path, repository: name(s.repository), host: name(s.host), state: s.state as SubmoduleState }
    bytes += Buffer.byteLength(JSON.stringify(kept))
    if (bytes > SUBMODULES_BYTES) break
    out.push(kept)
  }
  return out
}

const FOLDER_CHARS = 1_000
/** Of all their names together: the column's check allows 256 KB for the whole status. */
const FOLDERS_BYTES = 150_000

/** The folders that come first, as the platform or a run named them; a row that is none is left out. */
function keptAreas(raw: unknown): KeptArea[] {
  if (!Array.isArray(raw)) return []
  const out: KeptArea[] = []
  let bytes = 0
  for (const a of raw.slice(0, CODE_INDEX_AREAS) as Array<Record<string, unknown> | null>) {
    // PostgreSQL's jsonb takes no zero character and no half of a pair
    if (typeof a?.folder !== 'string' || a.folder.length === 0 || a.folder.length > FOLDER_CHARS || a.folder.includes('\u0000') || !a.folder.isWellFormed()) continue
    bytes += Buffer.byteLength(a.folder)
    if (bytes > FOLDERS_BYTES) break
    out.push({ folder: a.folder, open: a.open === true, files: count(a.files), indexed: count(a.indexed) })
  }
  return out
}

/** A sentence safe to keep: secrets masked, path-like words dropped, one line, at most 200 characters. */
export function cleanMessage(text: string): string {
  return redactSecretsInText(text)
    .replace(/[\r\n\t]+/g, ' ')
    // `/a/b`, `C:\a`, `./a`, `a/b/c.ts`: any word with a slash or backslash is a path or a ref
    .replace(/(?<!\S)\S*[\\/]\S*/g, '[path]')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, ERROR_MESSAGE_CHARS)
}

type RawRow = {
  workspace_id: string
  repository_id: string
  full_name: string
  default_branch: string | null
  removed: boolean
  position: number
  index_commit: string | null
  index_pending_commit: string | null
  index_pending_pushes: number
  index_status: KeptStatus | null
  index_updated_at: Date | null
}

const rowOf = (r: RawRow): IndexRow => ({
  workspaceId: r.workspace_id,
  repositoryId: r.repository_id,
  fullName: r.full_name,
  defaultBranch: r.default_branch,
  removed: r.removed,
  position: r.position,
  commit: r.index_commit,
  pendingCommit: r.index_pending_commit,
  pendingPushes: r.index_pending_pushes,
  status: r.index_status ? keptStatus(r.index_status as unknown as Partial<CodeIndexRepoStatus>) : null,
  updatedAt: r.index_updated_at,
})

/** The repositories a workspace checks out, in their order, with their index columns (those it opens on demand: reading.ts). */
export async function indexRows(tx: OrgTx, workspaceId: string, opts: { forUpdate?: boolean } = {}): Promise<IndexRow[]> {
  const rows = opts.forUpdate
    ? await tx.named('code_index.rows_for_update')<RawRow>`
        select wr.workspace_id, wr.repository_id, r.full_name, r.default_branch, r.removed_at is not null as removed, wr.position,
          wr.index_commit, wr.index_pending_commit, wr.index_pending_pushes, wr.index_status, wr.index_updated_at
        from workspace_repositories wr join repositories r on r.id = wr.repository_id
        where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and not wr.reading
        order by wr.position
        for update of wr`
    : await tx.named('code_index.rows')<RawRow>`
        select wr.workspace_id, wr.repository_id, r.full_name, r.default_branch, r.removed_at is not null as removed, wr.position,
          wr.index_commit, wr.index_pending_commit, wr.index_pending_pushes, wr.index_status, wr.index_updated_at
        from workspace_repositories wr join repositories r on r.id = wr.repository_id
        where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and not wr.reading
        order by wr.position`
  return rows.map(rowOf)
}

/** A workspace that checks a repository out, as the push subscriber sees it. */
export interface RepositoryWorkspace {
  workspaceId: string
  state: string
  desiredState: string
}

/** The workspaces (not deleted) that check `repositoryId` out; one that opens it on demand fetches it then (RPO-5.1). */
export async function workspacesOfRepository(tx: OrgTx, repositoryId: string): Promise<RepositoryWorkspace[]> {
  const rows = await tx.named('code_index.workspaces_of_repository')<{ id: string; state: string; desired_state: string }>`
    select w.id, w.state, w.desired_state from workspace_repositories wr join workspaces w on w.id = wr.workspace_id
    where wr.org_id = ${tx.orgId} and wr.repository_id = ${repositoryId} and not wr.reading and w.kind <> 'environment_build' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    order by w.id`
  return rows.map((r) => ({ workspaceId: r.id, state: r.state, desiredState: r.desired_state }))
}

/** The repository's name and default branch (null when the organisation has no such repository, or it was removed). */
export async function repositoryOf(tx: OrgTx, repositoryId: string): Promise<{ fullName: string; defaultBranch: string | null } | null> {
  const rows = await tx.named('code_index.repository')<{ full_name: string; default_branch: string | null }>`
    select full_name, default_branch from repositories where org_id = ${tx.orgId} and id = ${repositoryId} and removed_at is null`
  return rows[0] ? { fullName: rows[0].full_name, defaultBranch: rows[0].default_branch } : null
}

/** The workspace's state (null when it is gone). */
export async function workspaceState(tx: OrgTx, workspaceId: string): Promise<{ state: string; desiredState: string } | null> {
  const rows = await tx.named('code_index.workspace_state')<{ state: string; desired_state: string }>`
    select state, desired_state from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and state <> 'deleted'`
  return rows[0] ? { state: rows[0].state, desiredState: rows[0].desired_state } : null
}

/**
 * Notes a push the stopped runner did not get: the pending commit becomes `commit`, and the push count goes up by one
 * unless `commit` is already the pending one (a retried job or a redelivered webhook counts once). Returns whether the
 * row changed.
 */
export async function notePendingPush(tx: OrgTx, workspaceId: string, repositoryId: string, commit: string): Promise<boolean> {
  const rows = await tx.named('code_index.pending')`
    update workspace_repositories set index_pending_commit = ${commit}, index_pending_pushes = index_pending_pushes + 1
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = ${repositoryId}
      and index_pending_commit is distinct from ${commit} and index_commit is distinct from ${commit}
    returning 1`
  return rows.length > 0
}

/**
 * Keeps the runner's status of one repository. When the status shows the pending commit (or the commit pushed after
 * it is not known: any status after a start shows the default branch's head, which includes it), the pending commit
 * and its count are cleared: the runner caught up by itself at its start.
 */
export async function keepStatus(tx: OrgTx, workspaceId: string, repositoryId: string, status: KeptStatus, at: Date, opts: { clearPending: boolean }): Promise<void> {
  await tx.named('code_index.keep_status')`
    update workspace_repositories set
      index_status = ${status as unknown as Record<string, unknown>}::jsonb,
      index_commit = ${status.commit},
      index_updated_at = ${at},
      index_pending_commit = case when ${opts.clearPending} or index_pending_commit = ${status.commit} then null else index_pending_commit end,
      index_pending_pushes = case when ${opts.clearPending} or index_pending_commit = ${status.commit} then 0 else index_pending_pushes end
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = ${repositoryId}`
}
